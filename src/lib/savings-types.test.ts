import { describe, expect, it } from "vitest";
import {
  employeeIdsWithSavingsAlreadyPosted,
  isSavingsPlanWithdrawn,
  PayrollSavingsEntry,
  savingsDeductionBase,
  savingsPlanDisplayStatus,
  savingsSavedToDate,
  savingsWithdrawalMatchesPeriod,
  totalSavingsWithdrawalsForEmployee,
  updateStatusClient,
} from "@/lib/savings-types";

function entry(partial: Partial<PayrollSavingsEntry>): PayrollSavingsEntry {
  return {
    id: "entry-1",
    employeeId: "emp-1",
    planId: "plan-1",
    originalAmount: 250,
    overrideAmount: null,
    goalAmount: null,
    amountPaid: 0,
    remainingBalance: null,
    status: "pending",
    paused: false,
    lastUpdated: "2026-06-24T00:00:00Z",
    createdAt: "2026-06-24T00:00:00Z",
    ...partial,
  };
}

describe("savingsSavedToDate", () => {
  it("adds this period's deduction to the amount already saved", () => {
    expect(savingsSavedToDate([entry({ amountPaid: 3500 })], "emp-1", 250)).toBe(3750);
  });

  it("ignores another employee's balance", () => {
    expect(savingsSavedToDate([entry({ employeeId: "emp-2", amountPaid: 3500 })], "emp-1", 150)).toBe(150);
  });

  it("returns null when nothing has been saved and nothing is deducted", () => {
    expect(savingsSavedToDate([entry({ amountPaid: 0 })], "emp-1", 0)).toBeNull();
  });

  it("does not add this week again when the balance already includes it", () => {
    expect(savingsSavedToDate([entry({ amountPaid: 3750 })], "emp-1", 250, true)).toBe(3750);
  });
});

describe("employeeIdsWithSavingsAlreadyPosted", () => {
  it("keeps every employee on a replacement so the week is not added again", () => {
    const posted = employeeIdsWithSavingsAlreadyPosted(["lynn", "selwyn"], true, new Set());
    expect(posted.has("lynn")).toBe(true);
    expect(posted.has("selwyn")).toBe(true);
  });

  it("adds the week on a new run only for employees who do not already have that payment", () => {
    const posted = employeeIdsWithSavingsAlreadyPosted(["lynn", "selwyn"], false, new Set(["lynn"]));
    expect([...posted]).toEqual(["lynn"]);
  });
});

describe("savingsDeductionBase", () => {
  const entry = {
    originalAmount: 250,
    overrideAmount: 100,
    overrideEndDate: "2026-10-31",
  };

  it("replaces the plan deduction and does not add the override to it", () => {
    expect(savingsDeductionBase(250, entry, "2026-10-06")).toBe(100);
  });

  it("uses the plan deduction once the pay period starts after the override end date", () => {
    expect(savingsDeductionBase(250, entry, "2026-11-02")).toBe(250);
  });

  it("keeps the override on a pay period that starts on the end date", () => {
    expect(savingsDeductionBase(250, entry, "2026-10-31")).toBe(100);
  });
});

describe("updateStatusClient", () => {
  it("stays pending when payments only cover the weekly deduction and no goal is set", () => {
    const row = entry({ amountPaid: 250 });
    expect(updateStatusClient(row)).toBe("pending");
  });

  it("stays pending until recorded payments reach the goal", () => {
    const row = entry({ goalAmount: 1000, amountPaid: 250 });
    expect(updateStatusClient(row)).toBe("pending");
  });

  it("becomes paid when recorded payments reach the goal", () => {
    const row = entry({ goalAmount: 1000, amountPaid: 1000 });
    expect(updateStatusClient(row)).toBe("paid");
    expect(row.paused).toBe(false);
  });

  it("uses paused while the goal has not been reached", () => {
    const row = entry({ goalAmount: 1000, amountPaid: 250, paused: true });
    expect(updateStatusClient(row)).toBe("paused");
  });

  it("stays pending on the end date when no goal has been reached", () => {
    const row = entry({ amountPaid: 0 });
    expect(updateStatusClient(row, { endDate: "2026-12-15", today: "2026-12-15" })).toBe("pending");
  });

  it("turns paid the day after the end date even when no goal is set", () => {
    const row = entry({ amountPaid: 0 });
    expect(updateStatusClient(row, { endDate: "2026-12-15", today: "2026-12-16" })).toBe("paid");
  });

  it("stays pending for an open-ended plan with no goal", () => {
    const row = entry({ amountPaid: 500 });
    expect(updateStatusClient(row, { endDate: null, today: "2026-12-16" })).toBe("pending");
  });
});

describe("withdrawn vs pause vs completed", () => {
  it("treats completed plans with empty balance as withdrawn", () => {
    expect(isSavingsPlanWithdrawn({ status: "completed" }, entry({ amountPaid: 0 }))).toBe(true);
    expect(isSavingsPlanWithdrawn({ status: "completed" }, entry({ amountPaid: 100 }))).toBe(false);
    expect(isSavingsPlanWithdrawn({ status: "active" }, entry({ amountPaid: 0 }))).toBe(false);
  });

  it("shows paused separately from withdrawn", () => {
    expect(
      savingsPlanDisplayStatus({ status: "active" }, entry({ paused: true, status: "paused" }))
    ).toBe("paused");
    expect(
      savingsPlanDisplayStatus({ status: "completed" }, entry({ amountPaid: 0, paused: false }))
    ).toBe("withdrawn");
    expect(
      savingsPlanDisplayStatus({ status: "completed" }, entry({ amountPaid: 500 }))
    ).toBe("completed");
  });
});

describe("savings withdrawal payslip matching", () => {
  it("matches period end date and full period label", () => {
    expect(
      savingsWithdrawalMatchesPeriod("2026-12-15", "2026-12-09", "2026-12-15", "2026-12-09 - 2026-12-15")
    ).toBe(true);
    expect(
      savingsWithdrawalMatchesPeriod(
        "2026-12-09 - 2026-12-15",
        "2026-12-09",
        "2026-12-15",
        "2026-12-09 - 2026-12-15"
      )
    ).toBe(true);
    expect(
      savingsWithdrawalMatchesPeriod("2026-12-08", "2026-12-09", "2026-12-15", "2026-12-09 - 2026-12-15")
    ).toBe(false);
  });

  it("sums only this employee's withdrawals for the period", () => {
    const rows = [
      {
        employeeId: "emp-1",
        amount: 6000,
        payPeriod: "2026-12-15",
        entryType: "withdrawal" as const,
      },
      {
        employeeId: "emp-1",
        amount: 150,
        payPeriod: "2026-12-15",
        entryType: "payment" as const,
      },
      {
        employeeId: "emp-2",
        amount: 4750,
        payPeriod: "2026-12-15",
        entryType: "withdrawal" as const,
      },
    ];
    expect(
      totalSavingsWithdrawalsForEmployee(rows, "emp-1", "2026-12-09", "2026-12-15", "2026-12-09 - 2026-12-15")
    ).toBe(6000);
  });
});
