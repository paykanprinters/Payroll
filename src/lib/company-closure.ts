import { eachDayOfInterval, format, parseISO, subDays } from "date-fns";
import type { LeaveEntry, MockEmployee, TimesheetEntry } from "@/lib/mock-data-interfaces";
import type { PublicHoliday } from "@/hooks/use-public-holidays";
import { dayIsHolidayForEmployee } from "@/lib/payroll-calculations/helpers/earnings-helpers";
import { isLeaveEffectiveForPayroll } from "@/lib/leave-status";
import { computeEmployeeLeaveBalance, getEmployeeAnnualLeaveCycle } from "@/lib/leave-accrual";
import { isEmployeeActiveInPeriod } from "@/lib/employee-active-period";
import { calculateTimesheetMetrics, getWeeklyPeriodContaining } from "@/lib/timesheet-utils";
import { leaveDayTimes, type LeaveDaySchedule } from "@/lib/leave-timesheet-rows";

export type CompanyClosureStatus = "draft" | "published";

export interface CompanyClosure {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  payoutDate: string;
  status: CompanyClosureStatus;
  publishedAt?: string | null;
  excludedEmployeeIds: string[];
}

const DEFAULT_WORK_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"];

const iso = (d: Date) => format(d, "yyyy-MM-dd");

function workDaySet(workDays?: string[]) {
  return new Set((workDays && workDays.length > 0 ? workDays : DEFAULT_WORK_DAYS).map((d) => d.toLowerCase()));
}

/** Days already covered by other approved leave are not booked again. */
function daysOnOtherLeave(employeeId: string, leaveRecords: LeaveEntry[], closureId?: string): Set<string> {
  const days = new Set<string>();
  for (const r of leaveRecords) {
    if (r.employeeId !== employeeId || !isLeaveEffectiveForPayroll(r)) continue;
    if (closureId && r.closureId === closureId) continue;
    for (const d of eachDayOfInterval({ start: parseISO(r.startDate), end: parseISO(r.endDate) })) {
      days.add(iso(d));
    }
  }
  return days;
}

export type ClosureDays = {
  /** Scheduled work days that become leave (annual and/or unpaid after allocation). */
  leaveDays: string[];
  /** Public holidays on scheduled work days (paid as holidays, no leave used). */
  holidayDays: string[];
  /** Work days already on other approved leave. */
  alreadyOnLeave: string[];
};

export function expandClosureDays({
  closure,
  employee,
  holidays = [],
  workDays,
  leaveRecords = [],
}: {
  closure: Pick<CompanyClosure, "id" | "startDate" | "endDate">;
  employee: MockEmployee;
  holidays?: PublicHoliday[];
  workDays?: string[];
  leaveRecords?: LeaveEntry[];
}): ClosureDays {
  const result: ClosureDays = { leaveDays: [], holidayDays: [], alreadyOnLeave: [] };
  if (!closure.startDate || !closure.endDate || closure.startDate > closure.endDate) return result;
  const scheduled = workDaySet(workDays);
  const onLeave = daysOnOtherLeave(employee.id, leaveRecords, closure.id);

  for (const day of eachDayOfInterval({ start: parseISO(closure.startDate), end: parseISO(closure.endDate) })) {
    const date = iso(day);
    if (!scheduled.has(format(day, "EEEE").toLowerCase())) continue;
    if (employee.startDate && date < employee.startDate.slice(0, 10)) continue;
    if (employee.terminationDate && date > employee.terminationDate.slice(0, 10)) continue;
    if (dayIsHolidayForEmployee(date, employee, holidays)) {
      result.holidayDays.push(date);
    } else if (onLeave.has(date)) {
      result.alreadyOnLeave.push(date);
    } else {
      result.leaveDays.push(date);
    }
  }
  return result;
}

export function closureEmployees(closure: Pick<CompanyClosure, "startDate" | "endDate" | "excludedEmployeeIds">, employees: MockEmployee[]) {
  const excluded = new Set(closure.excludedEmployeeIds);
  return employees.filter(
    (e) =>
      !excluded.has(e.id) &&
      isEmployeeActiveInPeriod(e, parseISO(closure.startDate), parseISO(closure.endDate))
  );
}

export type ClosureCycleSegment = {
  cycleStart: string;
  cycleEnd: string;
  leaveDays: number;
  annualLeaveDays: number;
  unpaidLeaveDays: number;
  balanceBefore: number;
  balanceAfter: number;
};

export type ClosurePreviewRow = {
  employee: MockEmployee;
  leaveDays: number;
  holidayDays: number;
  alreadyOnLeave: number;
  /** Balance in the leave cycle the closure starts in. */
  balanceBefore: number;
  /** Balance after booking paid annual leave only (never negative). */
  balanceAfter: number;
  /** Closure weekdays (or fractions) booked as unpaid because annual leave ran out. */
  unpaidDays: number;
  segments: ClosureCycleSegment[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function groupDaysByLeaveCycle(employee: MockEmployee, days: string[]) {
  const groups = new Map<string, { cycleStart: Date; cycleEnd: Date; days: string[] }>();
  for (const day of days) {
    const cycle = getEmployeeAnnualLeaveCycle(employee, parseISO(day));
    const key = iso(cycle.cycleStart);
    const group = groups.get(key) || { ...cycle, days: [] };
    group.days.push(day);
    groups.set(key, group);
  }
  return Array.from(groups.values()).sort((a, b) => a.cycleStart.getTime() - b.cycleStart.getTime());
}

export type ClosurePartialAnnualDay = { date: string; fraction: number };

export type ClosureLeaveAllocation = {
  annualLeaveDays: string[];
  partialAnnualDays: ClosurePartialAnnualDay[];
  unpaidLeaveDays: string[];
};

/**
 * Walk closure leave days in order per leave cycle. Book Annual Leave only while balance
 * remains; any leftover fraction of a day is a partial annual day; the rest are Unpaid Leave.
 * Does not allow leave in advance within a cycle.
 */
export function allocateClosureLeaveDays({
  employee,
  leaveDays,
  leaveRecords,
  closureId,
}: {
  employee: MockEmployee;
  leaveDays: string[];
  leaveRecords: LeaveEntry[];
  closureId?: string;
}): ClosureLeaveAllocation {
  const otherLeave = leaveRecords.filter((r) => !closureId || r.closureId !== closureId);
  const annualLeaveDays: string[] = [];
  const partialAnnualDays: ClosurePartialAnnualDay[] = [];
  const unpaidLeaveDays: string[] = [];

  for (const group of groupDaysByLeaveCycle(employee, [...leaveDays].sort())) {
    const lastDay = group.days[group.days.length - 1];
    let remaining = computeEmployeeLeaveBalance(employee, otherLeave, parseISO(lastDay)).annual.remaining;
    // Caps at zero for allocation even if other paths still allow negative balances.
    remaining = Math.max(0, remaining);

    for (const date of group.days) {
      if (remaining >= 1) {
        annualLeaveDays.push(date);
        remaining = round2(remaining - 1);
      } else if (remaining > 0) {
        partialAnnualDays.push({ date, fraction: remaining });
        remaining = 0;
      } else {
        unpaidLeaveDays.push(date);
      }
    }
  }

  return { annualLeaveDays, partialAnnualDays, unpaidLeaveDays };
}

function annualWorkingDaysInAllocation(allocation: ClosureLeaveAllocation, dates: string[]) {
  const set = new Set(dates);
  const full = allocation.annualLeaveDays.filter((d) => set.has(d)).length;
  const partial = allocation.partialAnnualDays
    .filter((p) => set.has(p.date))
    .reduce((sum, p) => sum + p.fraction, 0);
  return round2(full + partial);
}

/**
 * Leave balance before and after booking the closure. Each leave cycle the closure touches is
 * measured at its own last closure day. Excess days become unpaid — balances do not go negative.
 */
export function buildClosurePreview({
  closure,
  employees,
  leaveRecords,
  holidays = [],
  workDays,
}: {
  closure: CompanyClosure;
  employees: MockEmployee[];
  leaveRecords: LeaveEntry[];
  holidays?: PublicHoliday[];
  workDays?: string[];
}): ClosurePreviewRow[] {
  const otherLeave = leaveRecords.filter((r) => r.closureId !== closure.id);
  return closureEmployees(closure, employees).map((employee) => {
    const days = expandClosureDays({ closure, employee, holidays, workDays, leaveRecords });
    const allocation = allocateClosureLeaveDays({
      employee,
      leaveDays: days.leaveDays,
      leaveRecords,
      closureId: closure.id,
    });
    const unpaidSet = new Set(allocation.unpaidLeaveDays);
    const partialByDate = new Map(allocation.partialAnnualDays.map((p) => [p.date, p.fraction]));

    const segments: ClosureCycleSegment[] = groupDaysByLeaveCycle(employee, days.leaveDays).map((group) => {
      const lastDay = group.days[group.days.length - 1];
      const before = Math.max(0, computeEmployeeLeaveBalance(employee, otherLeave, parseISO(lastDay)).annual.remaining);
      const annualTaken = annualWorkingDaysInAllocation(allocation, group.days);
      const unpaidTaken = round2(
        group.days.reduce((sum, date) => {
          if (unpaidSet.has(date)) return sum + 1;
          const fraction = partialByDate.get(date);
          return fraction != null ? sum + round2(1 - fraction) : sum;
        }, 0)
      );
      return {
        cycleStart: iso(group.cycleStart),
        cycleEnd: iso(group.cycleEnd),
        leaveDays: group.days.length,
        annualLeaveDays: annualTaken,
        unpaidLeaveDays: unpaidTaken,
        balanceBefore: before,
        balanceAfter: round2(Math.max(0, before - annualTaken)),
      };
    });
    const fallback = Math.max(
      0,
      computeEmployeeLeaveBalance(employee, otherLeave, parseISO(closure.startDate)).annual.remaining
    );
    const balanceBefore = segments[0]?.balanceBefore ?? fallback;
    const balanceAfter = segments[segments.length - 1]?.balanceAfter ?? fallback;
    const unpaidDays = round2(segments.reduce((sum, s) => sum + s.unpaidLeaveDays, 0));
    return {
      employee,
      leaveDays: days.leaveDays.length,
      holidayDays: days.holidayDays.length,
      alreadyOnLeave: days.alreadyOnLeave.length,
      balanceBefore,
      balanceAfter,
      unpaidDays,
      segments,
    };
  });
}

function leaveRecordForDates({
  dates,
  leaveType,
  closure,
  employee,
  newId,
  now,
  workingDaysOverride,
}: {
  dates: string[];
  leaveType: LeaveEntry["leaveType"];
  closure: Pick<CompanyClosure, "id" | "name">;
  employee: MockEmployee;
  newId: () => string;
  now: string;
  workingDaysOverride?: number;
}): LeaveEntry | null {
  if (dates.length === 0) return null;
  const sorted = [...dates].sort();
  const startDate = sorted[0];
  const endDate = sorted[sorted.length - 1];
  const totalDays = eachDayOfInterval({ start: parseISO(startDate), end: parseISO(endDate) }).length;
  return {
    id: newId(),
    employeeId: employee.id,
    leaveType,
    startDate,
    endDate,
    totalDays,
    workingDays: workingDaysOverride ?? sorted.length,
    reason: `Company closure: ${closure.name}`,
    status: "Approved",
    source: "admin",
    reviewedAt: now,
    closureId: closure.id,
  } satisfies LeaveEntry;
}

/**
 * Annual Leave and Unpaid Leave records per leave cycle. Annual leave is capped at the
 * remaining balance in that cycle; the rest is unpaid (no leave in advance).
 */
export function buildClosureLeaveRecords({
  closure,
  employee,
  leaveDays,
  leaveRecords = [],
  newId,
  now = new Date().toISOString(),
}: {
  closure: Pick<CompanyClosure, "id" | "name">;
  employee: MockEmployee;
  leaveDays: string[];
  leaveRecords?: LeaveEntry[];
  newId: () => string;
  now?: string;
}): LeaveEntry[] {
  if (leaveDays.length === 0) return [];
  const allocation = allocateClosureLeaveDays({
    employee,
    leaveDays,
    leaveRecords,
    closureId: closure.id,
  });
  const records: LeaveEntry[] = [];

  for (const group of groupDaysByLeaveCycle(employee, [...leaveDays].sort())) {
    const groupSet = new Set(group.days);
    const annualDates = [
      ...allocation.annualLeaveDays.filter((d) => groupSet.has(d)),
      ...allocation.partialAnnualDays.filter((p) => groupSet.has(p.date)).map((p) => p.date),
    ].sort();
    const unpaidDates = allocation.unpaidLeaveDays.filter((d) => groupSet.has(d)).sort();
    const annualWorking = annualWorkingDaysInAllocation(allocation, group.days);

    const annual = leaveRecordForDates({
      dates: annualDates,
      leaveType: "Annual Leave",
      closure,
      employee,
      newId,
      now,
      workingDaysOverride: annualWorking > 0 ? annualWorking : undefined,
    });
    if (annual) records.push(annual);

    const unpaid = leaveRecordForDates({
      dates: unpaidDates,
      leaveType: "Unpaid Leave",
      closure,
      employee,
      newId,
      now,
    });
    if (unpaid) records.push(unpaid);
  }

  return records;
}

export type ClosureWeekKind = "closing" | "shutdown" | "reopening";

export type ClosurePayWeek = {
  start: string;
  end: string;
  kind: ClosureWeekKind;
  /** Closing and full shutdown weeks are paid on the payout date; the re-opening week is paid normally. */
  paidInAdvance: boolean;
};

/** Pay weeks (cut-off based) touched by the closure. */
export function closurePayWeeks(closure: Pick<CompanyClosure, "startDate" | "endDate">, cutOffDay: number): ClosurePayWeek[] {
  if (!closure.startDate || !closure.endDate || closure.startDate > closure.endDate) return [];
  const weeks: ClosurePayWeek[] = [];
  let cursor = parseISO(closure.startDate);
  const last = parseISO(closure.endDate);
  while (cursor <= last) {
    const { start, end } = getWeeklyPeriodContaining(cursor, cutOffDay);
    const startIso = iso(start);
    const endIso = iso(end);
    const kind: ClosureWeekKind =
      startIso < closure.startDate ? "closing" : endIso > closure.endDate ? "reopening" : "shutdown";
    weeks.push({ start: startIso, end: endIso, kind, paidInAdvance: kind !== "reopening" });
    cursor = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
  }
  return weeks;
}

/** Last scheduled work day before the closure starts (a sensible default payout date). */
export function lastWorkDayBefore(startDate: string, workDays?: string[], holidays: PublicHoliday[] = []): string {
  const scheduled = workDaySet(workDays);
  let day = subDays(parseISO(startDate), 1);
  for (let i = 0; i < 14; i += 1) {
    const date = iso(day);
    const isHoliday = holidays.some((h) => (h.recurring ? h.date.slice(5) === date.slice(5) : h.date === date));
    if (scheduled.has(format(day, "EEEE").toLowerCase()) && !isHoliday) return date;
    day = subDays(day, 1);
  }
  return iso(subDays(parseISO(startDate), 1));
}

export type ClosureWorkHours = LeaveDaySchedule & {
  breakDurationMinutes?: number;
  paidLunch?: boolean;
};

/**
 * Approved leave timesheet rows for closure days (Annual Leave, prorated partial annual, or Unpaid).
 * Days that already have a timesheet are left alone.
 */
export function buildClosureTimesheets({
  closure,
  employee,
  leaveDays,
  leaveRecords = [],
  timesheets,
  workHours,
  newId,
  now = new Date().toISOString(),
}: {
  closure: Pick<CompanyClosure, "id" | "name">;
  employee: MockEmployee;
  leaveDays: string[];
  leaveRecords?: LeaveEntry[];
  timesheets: TimesheetEntry[];
  workHours?: ClosureWorkHours | null;
  newId: () => string;
  now?: string;
}): TimesheetEntry[] {
  const allocation = allocateClosureLeaveDays({
    employee,
    leaveDays,
    leaveRecords,
    closureId: closure.id,
  });
  const partialByDate = new Map(allocation.partialAnnualDays.map((p) => [p.date, p.fraction]));
  const unpaidSet = new Set(allocation.unpaidLeaveDays);
  const existing = new Set(timesheets.filter((t) => t.employeeId === employee.id).map((t) => t.date));

  return leaveDays
    .filter((date) => !existing.has(date))
    .map((date) => {
      const { timeIn, timeOut } = leaveDayTimes(date, workHours);
      const { totalWorkHours } = calculateTimesheetMetrics(
        { employeeId: employee.id, date: parseISO(date), timeIn, timeOut },
        employee,
        {
          breakDurationMinutes: workHours?.breakDurationMinutes,
          paidLunch: workHours?.paidLunch,
          dailyStartTime: workHours?.dailyStartTime,
          dailyEndTime: workHours?.dailyEndTime,
          fridayStartTime: workHours?.fridayStartTime,
          fridayEndTime: workHours?.fridayEndTime,
        }
      );
      const fraction = partialByDate.get(date);
      const leaveType: TimesheetEntry["leaveType"] = unpaidSet.has(date)
        ? "Unpaid Leave"
        : "Annual Leave";
      const hours =
        fraction != null ? Math.round(totalWorkHours * fraction * 100) / 100 : Math.round(totalWorkHours * 100) / 100;

      return {
        id: newId(),
        employeeId: employee.id,
        date,
        timeIn,
        timeOut,
        totalWorkHours: hours,
        overtimeHours: 0,
        lateArrival: false,
        earlyDeparture: false,
        absent: false,
        leaveType,
        closureId: closure.id,
        status: "Approved",
        approvedBy: "Company closure",
        approvedAt: now,
        auditLog: [
          {
            action: `Created from company closure (${closure.name})`,
            timestamp: now,
            user: "System (Closure)",
            captureMethod: "System",
          },
        ],
      } satisfies TimesheetEntry;
    });
}
