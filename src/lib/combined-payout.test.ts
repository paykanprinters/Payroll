import { describe, expect, it } from "vitest";
import {
  buildCombinedPayoutSummary,
  closurePayTodayPeriods,
  normalizePayslipPayDate,
} from "@/lib/combined-payout";
import type { MockEmployee, MockPayslip } from "@/lib/mock-data-interfaces";

const employees = [
  {
    id: "emp-1",
    firstName: "Lynn",
    lastName: "Adams",
    customEmployeeId: "KP001",
    bankName: "FNB",
    accountNumber: "123",
    branchCode: "250655",
  },
  {
    id: "emp-2",
    firstName: "Selwyn",
    lastName: "Botha",
    customEmployeeId: "KP002",
    bankName: "ABSA",
    accountNumber: "456",
    branchCode: "632005",
  },
] as MockEmployee[];

function slip(partial: Partial<MockPayslip> & Pick<MockPayslip, "id" | "employeeId" | "payPeriod" | "netPay">): MockPayslip {
  return {
    payDate: "17/12/2026",
    grossEarnings: 0,
    totalDeductions: 0,
    ...partial,
  } as MockPayslip;
}

describe("closurePayTodayPeriods", () => {
  it("prepends the last worked week before the first advance week", () => {
    const periods = closurePayTodayPeriods(
      [
        { start: "2026-12-16", end: "2026-12-22", kind: "closing" },
        { start: "2026-12-23", end: "2026-12-29", kind: "shutdown" },
        { start: "2026-12-30", end: "2027-01-05", kind: "shutdown" },
      ],
      2
    );
    expect(periods).toEqual([
      { start: "2026-12-09", end: "2026-12-15", kind: "last-week" },
      { start: "2026-12-16", end: "2026-12-22", kind: "advance", weekKind: "closing" },
      { start: "2026-12-23", end: "2026-12-29", kind: "advance", weekKind: "shutdown" },
      { start: "2026-12-30", end: "2027-01-05", kind: "advance", weekKind: "shutdown" },
    ]);
  });
});

describe("normalizePayslipPayDate", () => {
  it("accepts both slash and ISO formats", () => {
    expect(normalizePayslipPayDate("17/12/2026")).toBe("2026-12-17");
    expect(normalizePayslipPayDate("2026-12-17")).toBe("2026-12-17");
  });
});

describe("buildCombinedPayoutSummary", () => {
  const periods = closurePayTodayPeriods(
    [
      { start: "2026-12-16", end: "2026-12-22", kind: "closing" },
      { start: "2026-12-23", end: "2026-12-29", kind: "shutdown" },
      { start: "2026-12-30", end: "2027-01-05", kind: "shutdown" },
    ],
    2
  );

  it("sums each employee's nets across last week and advance weeks without merging slips", () => {
    const payslips = [
      slip({
        id: "p1",
        employeeId: "emp-1",
        payPeriod: "2026-12-09 - 2026-12-15",
        payDate: "15/12/2026",
        netPay: 1000,
      }),
      slip({
        id: "p2",
        employeeId: "emp-1",
        payPeriod: "2026-12-16 - 2026-12-22",
        netPay: 800,
      }),
      slip({
        id: "p3",
        employeeId: "emp-1",
        payPeriod: "2026-12-23 - 2026-12-29",
        netPay: 750,
      }),
      slip({
        id: "p4",
        employeeId: "emp-1",
        payPeriod: "2026-12-30 - 2027-01-05",
        netPay: 700,
      }),
      slip({
        id: "p5",
        employeeId: "emp-2",
        payPeriod: "2026-12-09 - 2026-12-15",
        payDate: "15/12/2026",
        netPay: 500,
      }),
      slip({
        id: "p6",
        employeeId: "emp-2",
        payPeriod: "2026-12-16 - 2026-12-22",
        netPay: 400,
      }),
    ];

    const summary = buildCombinedPayoutSummary({
      payslips,
      employees,
      periods,
      payoutDateIso: "2026-12-17",
    });

    expect(summary.rows).toHaveLength(2);
    const lynn = summary.rows.find((r) => r.employeeId === "emp-1");
    expect(lynn?.lines).toHaveLength(4);
    expect(lynn?.totalNet).toBe(3250);
    const selwyn = summary.rows.find((r) => r.employeeId === "emp-2");
    expect(selwyn?.totalNet).toBe(900);
    expect(summary.grandTotal).toBe(4150);
    expect(summary.missingPeriods).toEqual([]);
  });

  it("flags advance weeks with no payslips yet", () => {
    const payslips = [
      slip({
        id: "only-last",
        employeeId: "emp-1",
        payPeriod: "2026-12-09 - 2026-12-15",
        payDate: "15/12/2026",
        netPay: 1000,
      }),
    ];
    const summary = buildCombinedPayoutSummary({ payslips, employees, periods });
    expect(summary.missingPeriods.map((p) => p.start)).toEqual([
      "2026-12-16",
      "2026-12-23",
      "2026-12-30",
    ]);
    expect(summary.rows[0]?.totalNet).toBe(1000);
  });
});
