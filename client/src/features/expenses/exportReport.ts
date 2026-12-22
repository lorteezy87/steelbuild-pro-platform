import { fmtDate, fmtDateTime } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import type { CompanyProfile } from "@shared/company";
import {
  PAID_METHODS,
  REPORT_STATES,
  type PaidMethod,
} from "@shared/expenseReports";
import type { Receipt } from "./reportPdf";
import { loadLogo, loadReceipt } from "./receipts";

export type ReportData = RouterOutputs["expenseReports"]["get"];

const date = (day: string) => fmtDate(day, { year: true });
const localDay = (at: Date | string) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fileSafe = (name: string) =>
  name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");

export const paymentText = (
  report: Pick<ReportData, "paidOn" | "paidMethod" | "paidRef" | "paidByName">
) =>
  report.paidOn
    ? [
        date(report.paidOn),
        [
          PAID_METHODS[report.paidMethod as PaidMethod] ?? "",
          report.paidRef ?? "",
        ]
          .filter(Boolean)
          .join(" "),
        report.paidByName ? `recorded by ${report.paidByName}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

/** Builds the PDF and downloads it. Returns how many receipts could not be placed in it. */
export async function exportExpenseReport(
  report: ReportData,
  company: CompanyProfile,
  withReceipts: boolean,
  onProgress: (done: number, of: number) => void = () => {}
) {
  const { buildExpensePdf } = await import("./reportPdf");
  const wanted = withReceipts ? report.lines.filter(l => l.receiptUrl) : [];
  const receipts = new Map<number, Receipt>();
  // One at a time: a phone runs out of memory decoding twenty photos at once.
  for (const line of wanted) {
    onProgress(receipts.size, wanted.length);
    receipts.set(line.id, await loadReceipt(line.receiptUrl!));
  }
  const { bytes, unreadable } = await buildExpensePdf({
    company: {
      name: company.name,
      lines: [
        company.address.replace(/\s*\n\s*/g, ", "),
        [company.phone, company.email, company.website]
          .filter(Boolean)
          .join("  |  "),
      ].filter(Boolean),
    },
    logo: await loadLogo(company.logoUrl),
    number: report.number,
    title: report.title,
    purpose: report.purpose,
    employee: report.ownerName ?? "Unknown",
    periodStart: report.periodStart,
    periodEnd: report.periodEnd,
    stateLabel: REPORT_STATES[report.state],
    draft: report.state === "draft",
    submitted: report.submittedAt ? date(localDay(report.submittedAt)) : null,
    reimbursed: paymentText(report),
    advance: report.advance,
    lines: report.lines.map(l => ({
      ...l,
      approvedByName:
        l.state === "approved" || l.state === "invoiced"
          ? l.approvedByName
          : null,
      approvedOn: l.approvedAt ? localDay(l.approvedAt) : null,
    })),
    checks: report.checks,
    hidden: report.hidden,
    receipts: withReceipts ? receipts : null,
    fmtDate: date,
    printedAt: fmtDateTime(new Date()),
  });
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: "application/pdf" })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${report.number}_${fileSafe(report.ownerName ?? "")}_${report.periodStart}_to_${report.periodEnd}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { unreadable };
}
