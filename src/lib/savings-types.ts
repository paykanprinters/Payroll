"use client";

export type SavingsStatus = "arrears" | "paused" | "pending" | "paid";

export interface PayrollSavingsEntry {
  id: string;
  employeeId: string;
  planId: string;
  originalAmount: number;
  overrideAmount?: number | null;
  /** Last day the override replaces the plan deduction. Blank means it stays until cleared. */
  overrideEndDate?: string | null;
  /** Total the employee is saving toward. The weekly or monthly deduction stays on the plan. */
  goalAmount?: number | null;
  /** Money already saved before this system started taking deductions. */
  openingBalance?: number;
  amountPaid: number;
  remainingBalance: number | null; // generated in DB from the goal
  status: SavingsStatus;
  paused: boolean;
  pauseStartDate?: string | null; // yyyy-MM-dd
  nextPaymentDate?: string | null; // yyyy-MM-dd
  pauseReason?: string | null;
  lastUpdated: string; // ISO
  createdAt: string; // ISO
}

export interface SavingsPayment {
  id: string;
  planId: string;
  employeeId: string;
  amount: number;
  payPeriod: string;
  entryType: "payment" | "withdrawal";
  createdAt: string;
}

export function localDateString(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Amount payroll deducts for one period.
 * An override replaces the plan amount. It is not added to it.
 * A pay period that starts after the override end date uses the plan amount again.
 */
export function savingsDeductionBase(
  planAmount: number,
  entry: Pick<PayrollSavingsEntry, "originalAmount" | "overrideAmount" | "overrideEndDate"> | null,
  periodStart: string
): number {
  if (!entry) return planAmount;
  const planDeduction = Number.isFinite(entry.originalAmount) ? entry.originalAmount : planAmount;
  if (entry.overrideAmount == null) return planDeduction;
  if (entry.overrideEndDate && periodStart.slice(0, 10) > entry.overrideEndDate.slice(0, 10)) {
    return planDeduction;
  }
  return entry.overrideAmount;
}

/**
 * Total already saved once this payslip's savings deduction is included.
 * amountPaid is the balance before this period is recorded.
 * Returns null when the employee has no savings balance and no deduction this period.
 */
export function savingsSavedToDate(
  entries: Pick<PayrollSavingsEntry, "employeeId" | "amountPaid">[] | null | undefined,
  employeeId: string,
  periodSavingsDeduction: number,
  periodAlreadyIncluded = false
): number | null {
  const savedBefore = (entries ?? [])
    .filter((entry) => entry.employeeId === employeeId)
    .reduce((sum, entry) => sum + (Number(entry.amountPaid) || 0), 0);
  const period = Number(periodSavingsDeduction) || 0;
  if (savedBefore === 0 && period === 0) return null;
  if (periodAlreadyIncluded) return Math.round(savedBefore * 100) / 100;
  return Math.round((savedBefore + period) * 100) / 100;
}

/**
 * Employees whose savings tab already includes this period.
 * A replacement never adds the week again, even when the payment lookup is empty.
 * A new run adds it only for people who do not already have a payment for that period.
 */
export function employeeIdsWithSavingsAlreadyPosted(
  employeeIds: readonly string[],
  replaceExisting: boolean,
  postedThisPeriod: ReadonlySet<string>
): Set<string> {
  if (replaceExisting) return new Set(employeeIds);
  return new Set(postedThisPeriod);
}

/** The end date is the last day the plan still collects. The next day it is finished. */
export function savingsScheduleFinished(endDate: string | null | undefined, today = localDateString()): boolean {
  if (!endDate) return false;
  return endDate.slice(0, 10) < today;
}

export const statusColorMap: Record<SavingsStatus, string> = {
  arrears: "bg-red-100 text-red-700 border-red-200",
  paused: "bg-blue-100 text-blue-700 border-blue-200",
  pending: "bg-amber-100 text-amber-700 border-amber-200",
  paid: "bg-green-100 text-green-700 border-green-200",
};

export function updateStatusClient(
  entry: PayrollSavingsEntry,
  schedule?: { endDate?: string | null; today?: string }
): SavingsStatus {
  // Optional auto-unpause: if nextPaymentDate reached, clear paused
  if (entry.paused && entry.nextPaymentDate) {
    const now = new Date();
    const next = new Date(entry.nextPaymentDate);
    if (!isNaN(next.getTime()) && next <= now) {
      entry.paused = false;
    }
  }

  const today = schedule?.today ?? localDateString();
  const goal = entry.goalAmount;
  const goalReached = goal != null && goal > 0 && entry.amountPaid >= goal;
  const scheduleFinished = savingsScheduleFinished(schedule?.endDate, today);
  if (goalReached || scheduleFinished) {
    entry.status = "paid";
    entry.paused = false;
  } else if (entry.paused) {
    entry.status = "paused";
  } else {
    entry.status = "pending";
  }
  return entry.status;
}

export function savingsTrackingStatus(
  entry: PayrollSavingsEntry,
  endDate?: string | null,
  today?: string
): SavingsStatus {
  return updateStatusClient({ ...entry }, { endDate, today });
}

/** Label shown on the payslip for a non-taxable savings payout. */
export const SAVINGS_WITHDRAWAL_PAYSLIP_LABEL = "Savings Withdrawal (payout, not taxed)";

/**
 * Withdrawals are stored against a pay-period end date (yyyy-MM-dd) or the full
 * "start - end" label. Match either so the payout lands on the right slip.
 */
export function savingsWithdrawalMatchesPeriod(
  payPeriod: string,
  periodStart: string,
  periodEnd: string,
  periodLabel: string
): boolean {
  const key = (payPeriod || "").trim();
  if (!key) return false;
  if (key === periodEnd || key === periodLabel) return true;
  if (/^\d{4}-\d{2}-\d{2}$/.test(key) && key >= periodStart && key <= periodEnd) return true;
  return false;
}

export function totalSavingsWithdrawalsForEmployee(
  withdrawals: Pick<SavingsPayment, "employeeId" | "amount" | "payPeriod" | "entryType">[] | null | undefined,
  employeeId: string,
  periodStart: string,
  periodEnd: string,
  periodLabel: string
): number {
  const total = (withdrawals ?? [])
    .filter(
      (row) =>
        row.employeeId === employeeId &&
        row.entryType === "withdrawal" &&
        savingsWithdrawalMatchesPeriod(row.payPeriod, periodStart, periodEnd, periodLabel)
    )
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  return Math.round(total * 100) / 100;
}

export type SavingsPlanDisplayStatus = "active" | "paused" | "withdrawn" | "completed";

/**
 * Full payout closes the plan (status completed, balance 0).
 * That is shown as Withdrawn — distinct from Pause (temporary skip) and Completed (goal/schedule finished with money still held).
 */
export function isSavingsPlanWithdrawn(
  plan: { status: string },
  entry: Pick<PayrollSavingsEntry, "amountPaid"> | null | undefined
): boolean {
  if (plan.status !== "completed") return false;
  // Need a tracked entry: empty balance after payout. Completed with no entry stays "completed".
  if (!entry) return false;
  return (Number(entry.amountPaid) || 0) <= 0;
}

export function savingsPlanDisplayStatus(
  plan: { status: string },
  entry: PayrollSavingsEntry | null | undefined,
  endDate?: string | null
): SavingsPlanDisplayStatus {
  if (isSavingsPlanWithdrawn(plan, entry)) return "withdrawn";
  if (plan.status === "completed") return "completed";
  if (entry?.paused) return "paused";
  if (entry) {
    const tracking = savingsTrackingStatus(entry, endDate ?? null);
    if (tracking === "paused") return "paused";
  }
  return "active";
}
