import { format, parseISO, subDays } from "date-fns";
import type { MockEmployee, MockPayslip } from "@/lib/mock-data-interfaces";
import type { ClosurePayWeek } from "@/lib/company-closure";
import { getWeeklyPeriodContaining } from "@/lib/timesheet-utils";
import { calendarDateFromIso, payslipsForPayrollPeriod } from "@/lib/payroll-period-guard";

export type CombinedPayoutPeriodKind = "last-week" | "advance";

export type CombinedPayoutPeriod = {
  start: string;
  end: string;
  kind: CombinedPayoutPeriodKind;
  /** Closing / shutdown when kind is advance. */
  weekKind?: ClosurePayWeek["kind"];
};

export type CombinedPayoutLine = {
  periodStart: string;
  periodEnd: string;
  payPeriod: string;
  kind: CombinedPayoutPeriodKind;
  netPay: number;
  payslipId: string;
};

export type CombinedPayoutEmployeeRow = {
  employeeId: string;
  employeeName: string;
  customEmployeeId: string;
  bankName: string;
  accountNumber: string;
  branchCode: string;
  lines: CombinedPayoutLine[];
  totalNet: number;
};

export type CombinedPayoutSummary = {
  periods: CombinedPayoutPeriod[];
  rows: CombinedPayoutEmployeeRow[];
  grandTotal: number;
  missingPeriods: CombinedPayoutPeriod[];
};

const iso = (d: Date) => format(d, "yyyy-MM-dd");

/**
 * Weeks the payroll admin needs for "pay today": the last worked week before the
 * first advance week, plus every closure advance week. Tax stays on separate slips;
 * this only groups nets for the bank payment.
 */
export function closurePayTodayPeriods(
  advanceWeeks: Pick<ClosurePayWeek, "start" | "end" | "kind">[],
  cutOffDay: number
): CombinedPayoutPeriod[] {
  if (advanceWeeks.length === 0) return [];

  const first = advanceWeeks[0];
  const dayBefore = subDays(parseISO(first.start), 1);
  const { start, end } = getWeeklyPeriodContaining(dayBefore, cutOffDay);
  const lastWeek: CombinedPayoutPeriod = {
    start: iso(start),
    end: iso(end),
    kind: "last-week",
  };

  const advance: CombinedPayoutPeriod[] = advanceWeeks.map((week) => ({
    start: week.start,
    end: week.end,
    kind: "advance",
    weekKind: week.kind,
  }));

  if (lastWeek.start === first.start && lastWeek.end === first.end) {
    return advance;
  }
  return [lastWeek, ...advance];
}

/** Normalise stored pay dates (dd/MM/yyyy or yyyy-MM-dd) to yyyy-MM-dd. */
export function normalizePayslipPayDate(payDate: string | null | undefined): string | null {
  if (!payDate) return null;
  const trimmed = payDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const [, dd, mm, yyyy] = slash;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  return null;
}

function employeeLabel(employee: MockEmployee | undefined, employeeId: string) {
  if (!employee) {
    return { employeeName: "Unknown employee", customEmployeeId: "—", bankName: "", accountNumber: "", branchCode: "" };
  }
  return {
    employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
    customEmployeeId: employee.customEmployeeId || "—",
    bankName: employee.bankName || "—",
    accountNumber: employee.accountNumber || "—",
    branchCode: employee.branchCode || "—",
  };
}

/**
 * Read-only roll-up: one row per employee with each week's net and a total to bank.
 * Does not change payslips, tax, or runs.
 */
export function buildCombinedPayoutSummary(args: {
  payslips: MockPayslip[];
  employees: MockEmployee[];
  periods: CombinedPayoutPeriod[];
  /** When set, also include slips stamped with this pay date (yyyy-MM-dd). */
  payoutDateIso?: string | null;
}): CombinedPayoutSummary {
  const { payslips, employees, periods, payoutDateIso } = args;
  const byEmployee = new Map<string, CombinedPayoutEmployeeRow>();

  const ensureRow = (employeeId: string) => {
    let row = byEmployee.get(employeeId);
    if (!row) {
      const employee = employees.find((e) => e.id === employeeId);
      row = {
        employeeId,
        ...employeeLabel(employee, employeeId),
        lines: [],
        totalNet: 0,
      };
      byEmployee.set(employeeId, row);
    }
    return row;
  };

  const seenPayslipIds = new Set<string>();

  for (const period of periods) {
    const slips = payslipsForPayrollPeriod(
      payslips,
      calendarDateFromIso(period.start),
      calendarDateFromIso(period.end)
    );
    for (const slip of slips) {
      if (seenPayslipIds.has(slip.id)) continue;
      seenPayslipIds.add(slip.id);
      const row = ensureRow(slip.employeeId);
      const net = Number(slip.netPay) || 0;
      row.lines.push({
        periodStart: period.start,
        periodEnd: period.end,
        payPeriod: slip.payPeriod,
        kind: period.kind,
        netPay: net,
        payslipId: slip.id,
      });
      row.totalNet = Math.round((row.totalNet + net) * 100) / 100;
    }
  }

  if (payoutDateIso) {
    for (const slip of payslips) {
      if (seenPayslipIds.has(slip.id)) continue;
      if (normalizePayslipPayDate(slip.payDate) !== payoutDateIso) continue;
      seenPayslipIds.add(slip.id);
      const row = ensureRow(slip.employeeId);
      const net = Number(slip.netPay) || 0;
      const [periodStart = "", periodEnd = ""] = slip.payPeriod.split(" - ").map((s) => s.trim());
      row.lines.push({
        periodStart,
        periodEnd,
        payPeriod: slip.payPeriod,
        kind: "advance",
        netPay: net,
        payslipId: slip.id,
      });
      row.totalNet = Math.round((row.totalNet + net) * 100) / 100;
    }
  }

  const rows = Array.from(byEmployee.values()).sort((a, b) =>
    a.employeeName.localeCompare(b.employeeName, "en", { sensitivity: "base" })
  );

  for (const row of rows) {
    row.lines.sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  }

  const missingPeriods = periods.filter((period) => {
    const slips = payslipsForPayrollPeriod(
      payslips,
      calendarDateFromIso(period.start),
      calendarDateFromIso(period.end)
    );
    return slips.length === 0;
  });

  const grandTotal = Math.round(rows.reduce((sum, row) => sum + row.totalNet, 0) * 100) / 100;

  return { periods, rows, grandTotal, missingPeriods };
}
