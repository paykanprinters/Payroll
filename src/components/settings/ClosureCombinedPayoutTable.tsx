"use client";

import React, { useMemo } from "react";
import { format, parseISO } from "date-fns";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { ClosurePayWeek } from "@/lib/company-closure";
import type { MockEmployee, MockPayslip } from "@/lib/mock-data-interfaces";
import {
  buildCombinedPayoutSummary,
  closurePayTodayPeriods,
  type CombinedPayoutPeriod,
} from "@/lib/combined-payout";

const money = (value: number) =>
  `R ${value.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const periodLabel = (period: CombinedPayoutPeriod) => {
  const range = `${format(parseISO(period.start), "d MMM")} – ${format(parseISO(period.end), "d MMM")}`;
  if (period.kind === "last-week") return `Last week ${range}`;
  if (period.weekKind === "closing") return `Closing ${range}`;
  return `Advance ${range}`;
};

interface Props {
  closureName: string;
  payoutDateIso: string;
  advanceWeeks: ClosurePayWeek[];
  cutOffDay: number;
  payslips: MockPayslip[];
  employees: MockEmployee[];
}

const ClosureCombinedPayoutTable: React.FC<Props> = ({
  closureName,
  payoutDateIso,
  advanceWeeks,
  cutOffDay,
  payslips,
  employees,
}) => {
  const periods = useMemo(
    () => closurePayTodayPeriods(advanceWeeks, cutOffDay),
    [advanceWeeks, cutOffDay]
  );

  const summary = useMemo(
    () =>
      buildCombinedPayoutSummary({
        payslips,
        employees,
        periods,
        payoutDateIso,
      }),
    [payslips, employees, periods, payoutDateIso]
  );

  if (periods.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pay today (combined)</CardTitle>
        <CardDescription>
          For {closureName} on {format(parseISO(payoutDateIso), "EEE d MMM yyyy")}. Each week stays on its own
          payslip for PAYE/UIF — this only adds the nets so you can see what to bank per employee today.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {summary.missingPeriods.length > 0 && (
          <Alert>
            <AlertTitle>Some weeks are not generated yet</AlertTitle>
            <AlertDescription>
              Missing:{" "}
              {summary.missingPeriods.map((p) => periodLabel(p)).join(" · ")}. Process those weeks first — totals
              below only include slips that exist.
            </AlertDescription>
          </Alert>
        )}

        {summary.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No payslips yet for the last worked week or advance weeks. Generate the normal last week, then Process
            week for each advance week above.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  {periods.map((period) => (
                    <TableHead key={`${period.start}-${period.end}`} className="text-right whitespace-nowrap">
                      <div className="flex flex-col items-end gap-1">
                        <span>{periodLabel(period)}</span>
                        <Badge variant="outline" className="font-normal">
                          {period.kind === "last-week" ? "Worked" : "Advance"}
                        </Badge>
                      </div>
                    </TableHead>
                  ))}
                  <TableHead className="text-right whitespace-nowrap">Total to pay today</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.rows.map((row) => (
                  <TableRow key={row.employeeId}>
                    <TableCell>
                      <p className="font-medium">{row.employeeName}</p>
                      <p className="text-xs text-muted-foreground">{row.customEmployeeId}</p>
                      <p className="text-xs text-muted-foreground">
                        {row.bankName} · {row.accountNumber}
                      </p>
                    </TableCell>
                    {periods.map((period) => {
                      const line = row.lines.find(
                        (l) => l.periodStart === period.start && l.periodEnd === period.end
                      );
                      return (
                        <TableCell key={`${row.employeeId}-${period.start}`} className="text-right tabular-nums">
                          {line ? money(line.netPay) : "—"}
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-right font-semibold tabular-nums">{money(row.totalNet)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="bg-muted/40">
                  <TableCell className="font-medium">All employees</TableCell>
                  {periods.map((period) => {
                    const colTotal = summary.rows.reduce((sum, row) => {
                      const line = row.lines.find(
                        (l) => l.periodStart === period.start && l.periodEnd === period.end
                      );
                      return sum + (line?.netPay ?? 0);
                    }, 0);
                    return (
                      <TableCell key={`total-${period.start}`} className="text-right tabular-nums font-medium">
                        {money(Math.round(colTotal * 100) / 100)}
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-right tabular-nums font-semibold">{money(summary.grandTotal)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default ClosureCombinedPayoutTable;
