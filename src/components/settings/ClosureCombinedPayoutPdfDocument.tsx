"use client";

import React from "react";
import { Document, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { format, parseISO } from "date-fns";
import type { MockCompanyDetails } from "@/lib/mock-data-interfaces";
import type { ReportDesignSettings } from "@/lib/report-design-interfaces";
import type { CombinedPayoutPeriod, CombinedPayoutSummary } from "@/lib/combined-payout";
import { resolveCompanyLogoSource, resolveReportLogoDimensions } from "@/lib/document-logo";

const styles = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 44, paddingHorizontal: 36, fontSize: 8.5, color: "#0f172a" },
  sheet: {
    position: "absolute",
    top: 14,
    left: 14,
    right: 14,
    bottom: 14,
    borderWidth: 1,
    borderColor: "#94a3b8",
    borderRadius: 10,
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  companyInfo: { alignItems: "flex-end", fontSize: 8, lineHeight: 1.35 },
  companyName: { fontSize: 11, fontWeight: 700, marginBottom: 2 },
  rule: { height: 1, backgroundColor: "#e2e8f0", marginTop: 8, marginBottom: 10 },
  title: { fontSize: 13, fontWeight: 700, textAlign: "center", marginBottom: 8 },
  banner: {
    padding: 7,
    marginBottom: 8,
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#fdba74",
    borderRadius: 6,
    color: "#9a3412",
    fontSize: 8,
  },
  meta: {
    padding: 8,
    marginBottom: 8,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 6,
    fontSize: 8,
    lineHeight: 1.4,
  },
  muted: { color: "#64748b" },
  bold: { fontWeight: 700 },
  paragraph: { marginBottom: 6, fontSize: 8 },
  table: { marginTop: 6 },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#e2e8f0", alignItems: "flex-start" },
  cell: { paddingVertical: 4, paddingRight: 3 },
  headerCell: { fontWeight: 700 },
  footer: {
    marginTop: 14,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    fontSize: 7.5,
    color: "#64748b",
  },
  pageNumber: { position: "absolute", bottom: 22, right: 36, fontSize: 7.5, color: "#94a3b8" },
});

const money = (n: number) =>
  `R ${n.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, "\u00a0")}`;

export const closurePayoutPeriodLabel = (period: CombinedPayoutPeriod) => {
  const range = `${format(parseISO(period.start), "d MMM")} – ${format(parseISO(period.end), "d MMM")}`;
  if (period.kind === "last-week") return `Last week\n${range}`;
  if (period.weekKind === "closing") return `Closing\n${range}`;
  return `Advance\n${range}`;
};

type Props = {
  closureName: string;
  payoutDateIso: string;
  summary: CombinedPayoutSummary;
  companyDetails: MockCompanyDetails | null;
  reportDesignSettings: ReportDesignSettings;
  generatedAt?: Date;
};

const ClosureCombinedPayoutPdfDocument: React.FC<Props> = ({
  closureName,
  payoutDateIso,
  summary,
  companyDetails,
  reportDesignSettings,
  generatedAt = new Date(),
}) => {
  const companyName = companyDetails?.companyLegalName || companyDetails?.companyTradingName || "";
  const logoSrc = reportDesignSettings.includeCompanyLogo
    ? resolveCompanyLogoSource(companyDetails?.logoUrl)
    : undefined;
  const logoDims = resolveReportLogoDimensions(reportDesignSettings, companyDetails);
  const pageSize =
    reportDesignSettings.defaultReportPaperSize === "Letter"
      ? "LETTER"
      : reportDesignSettings.defaultReportPaperSize;

  const periodCount = summary.periods.length;
  const periodWidth = periodCount > 0 ? `${Math.min(12, Math.floor(48 / periodCount))}%` : "12%";
  const employeeWidth = "28%";
  const bankWidth = "18%";
  const totalWidth = "12%";

  const colTotal = (period: CombinedPayoutPeriod) =>
    Math.round(
      summary.rows.reduce((sum, row) => {
        const line = row.lines.find((l) => l.periodStart === period.start && l.periodEnd === period.end);
        return sum + (line?.netPay ?? 0);
      }, 0) * 100
    ) / 100;

  return (
    <Document title={`Closure payout — ${closureName}`}>
      <Page size={pageSize} orientation="landscape" style={styles.page}>
        {reportDesignSettings.showPageBorder !== false && <View style={styles.sheet} fixed />}

        {(reportDesignSettings.includeCompanyDetails || logoSrc) && (
          <View style={styles.headerRow}>
            <View>
              {logoSrc && (
                <Image
                  src={logoSrc}
                  style={{ width: logoDims.width, height: logoDims.height, objectFit: "contain" }}
                />
              )}
            </View>
            {reportDesignSettings.includeCompanyDetails && (
              <View style={styles.companyInfo}>
                <Text style={styles.companyName}>{companyName}</Text>
                {!!companyDetails?.companyTradingName &&
                  companyDetails.companyTradingName !== companyName && (
                    <Text>{companyDetails.companyTradingName}</Text>
                  )}
                {!!companyDetails?.physicalAddress && <Text>{companyDetails.physicalAddress}</Text>}
                {!!companyDetails?.companyRegistrationNumber && (
                  <Text>{`Reg. No: ${companyDetails.companyRegistrationNumber}`}</Text>
                )}
              </View>
            )}
          </View>
        )}
        <View style={styles.rule} />

        <Text style={styles.title}>Company closure — combined bank payout</Text>

        <View style={styles.banner}>
          <Text>
            <Text style={styles.bold}>Confidential</Text>
            {" — contains employee net pay and banking details. Handle according to your data protection policy."}
          </Text>
        </View>

        <View style={styles.meta}>
          <Text>
            <Text style={styles.bold}>Closure: </Text>
            {closureName}
          </Text>
          <Text>
            <Text style={styles.bold}>Payout date: </Text>
            {format(parseISO(payoutDateIso), "EEEE d MMMM yyyy")}
          </Text>
          <Text style={[styles.muted, { marginTop: 3 }]}>{`Generated ${generatedAt.toLocaleString("en-ZA")}`}</Text>
        </View>

        <Text style={styles.paragraph}>
          Each week stays on its own payslip for PAYE and UIF. This report only adds the nets so you can see what
          to bank per employee. Last week is the final worked week before advance payout; advance weeks are paid
          on the closure payout date.
        </Text>

        {summary.missingPeriods.length > 0 && (
          <View style={[styles.banner, { backgroundColor: "#fef2f2", borderColor: "#fca5a5", color: "#991b1b" }]}>
            <Text>
              {`Missing weeks (not included in totals): ${summary.missingPeriods
                .map((p) => closurePayoutPeriodLabel(p).replace("\n", " "))
                .join(" · ")}`}
            </Text>
          </View>
        )}

        <View style={styles.table}>
          <View style={styles.row} wrap={false} fixed>
            <Text style={[styles.cell, styles.headerCell, { width: employeeWidth }]}>Employee</Text>
            <Text style={[styles.cell, styles.headerCell, { width: bankWidth }]}>Bank</Text>
            {summary.periods.map((period) => (
              <Text
                key={`${period.start}-${period.end}`}
                style={[styles.cell, styles.headerCell, { width: periodWidth, textAlign: "right" }]}
              >
                {closurePayoutPeriodLabel(period)}
              </Text>
            ))}
            <Text style={[styles.cell, styles.headerCell, { width: totalWidth, textAlign: "right" }]}>
              Total to pay
            </Text>
          </View>

          {summary.rows.map((row) => (
            <View key={row.employeeId} style={styles.row} wrap={false}>
              <View style={[styles.cell, { width: employeeWidth }]}>
                <Text style={styles.bold}>{row.employeeName}</Text>
                <Text style={styles.muted}>{row.customEmployeeId}</Text>
              </View>
              <View style={[styles.cell, { width: bankWidth }]}>
                <Text>{row.bankName || "—"}</Text>
                <Text style={styles.muted}>{row.accountNumber || "—"}</Text>
              </View>
              {summary.periods.map((period) => {
                const line = row.lines.find(
                  (l) => l.periodStart === period.start && l.periodEnd === period.end
                );
                return (
                  <Text
                    key={`${row.employeeId}-${period.start}`}
                    style={[styles.cell, { width: periodWidth, textAlign: "right" }]}
                  >
                    {line ? money(line.netPay) : "—"}
                  </Text>
                );
              })}
              <Text style={[styles.cell, styles.bold, { width: totalWidth, textAlign: "right" }]}>
                {money(row.totalNet)}
              </Text>
            </View>
          ))}

          <View style={styles.row} wrap={false}>
            <Text style={[styles.cell, styles.headerCell, { width: employeeWidth }]}>All employees</Text>
            <Text style={[styles.cell, { width: bankWidth }]} />
            {summary.periods.map((period) => (
              <Text
                key={`total-${period.start}`}
                style={[styles.cell, styles.headerCell, { width: periodWidth, textAlign: "right" }]}
              >
                {money(colTotal(period))}
              </Text>
            ))}
            <Text style={[styles.cell, styles.headerCell, { width: totalWidth, textAlign: "right" }]}>
              {money(summary.grandTotal)}
            </Text>
          </View>
        </View>

        <Text style={styles.footer}>
          Internal payroll report. Reconcile with individual payslips and the payroll run before transferring
          funds. Loan repayments already reduce the nets shown.
        </Text>

        <Text
          style={styles.pageNumber}
          fixed
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </Page>
    </Document>
  );
};

export default ClosureCombinedPayoutPdfDocument;
