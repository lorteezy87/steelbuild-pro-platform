import { Pill } from "@/components/ks/Status";
import { trpc } from "@/lib/trpc";
import { REPORT_STATES, type ExpenseReportState } from "@shared/expenseReports";

const TONE = {
  draft: "gray",
  submitted: "amber",
  returned: "red",
  approved: "green",
  paid: "blue",
} as const;
export const ReportState = ({ state }: { state: ExpenseReportState }) => (
  <Pill tone={TONE[state]}>{REPORT_STATES[state]}</Pill>
);

/** Everything on screen that an expense or a report changes. */
export function useExpenseRefresh() {
  const utils = trpc.useUtils();
  return () =>
    Promise.all([
      utils.expenses.invalidate(),
      utils.expenseReports.invalidate(),
      utils.ref.badges.invalidate(),
      utils.financials.summary.invalidate(),
    ]);
}
