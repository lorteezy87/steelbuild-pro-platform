/**
 * Expense reports: what state a report is in, what is owed, and what to look at before it is sent or approved.
 * The server, the screens and the PDF all use these, so they can never disagree.
 */
export type ReportLine = {
  id: number;
  projectId: number;
  expenseDate: string;
  amount: number;
  state: string;
  vendor: string | null;
  description: string | null;
  expenseCodeId: number | null;
  codeName?: string | null;
  unit: string | null;
  quantity: number | null;
  unitRate: number | null;
  paidWith: string;
  receiptUrl: string | null;
  noReceiptReason: string | null;
};
export type ReportHead = {
  purpose: string | null;
  periodStart: string;
  periodEnd: string;
  advance: number;
  submittedAt: Date | string | null;
  paidOn: string | null;
};

export const REPORT_STATES = {
  draft: "Draft",
  submitted: "Awaiting approval",
  returned: "Needs correction",
  approved: "Approved",
  paid: "Reimbursed",
} as const;
export type ExpenseReportState = keyof typeof REPORT_STATES;

export const PAID_METHODS = {
  payroll: "Payroll",
  check: "Check",
  ach: "Direct deposit",
  cash: "Cash",
  other: "Other",
} as const;
export type PaidMethod = keyof typeof PAID_METHODS;

export const EXPENSE_UNITS = {
  mile: { one: "mile", many: "miles", rate: "Rate per mile ($)" },
  day: { one: "day", many: "days", rate: "Rate per day ($)" },
} as const;
export type ExpenseUnit = keyof typeof EXPENSE_UNITS;
export const isExpenseUnit = (u: unknown): u is ExpenseUnit =>
  u === "mile" || u === "day";

/** The IRS asks for a receipt from this amount up; lodging needs one at any amount (26 CFR 1.274-5(c)(2)). */
export const RECEIPT_FROM = 75;
/** Expenses turned in within 60 days fall inside the IRS safe harbor (26 CFR 1.62-2(g)(2)). */
export const LATE_AFTER_DAYS = 60;

export const reportNumber = (id: number) => `ER-${String(id).padStart(4, "0")}`;

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
export const sumMoney = (values: number[]) =>
  values.reduce((n, v) => n + cents(v), 0) / 100;
export const unitAmount = (quantity: number, rate: number) =>
  // Through a fixed-point string first: 1.005 * 100 is 100.49999… in floating point.
  Math.round(Number((quantity * rate * 100).toFixed(6))) / 100;

const open = (state: string) => state === "saved" || state === "rejected";
const cleared = (state: string) => state === "approved" || state === "invoiced";

export function reportState(
  head: Pick<ReportHead, "submittedAt" | "paidOn">,
  lines: Pick<ReportLine, "state">[]
): ExpenseReportState {
  if (head.paidOn) return "paid";
  // Until it is sent in it is a draft, even when it gathers expenses approved one at a time.
  if (!head.submittedAt || !lines.length) return "draft";
  if (lines.some(l => open(l.state))) return "returned";
  return lines.every(l => cleared(l.state)) ? "approved" : "submitted";
}

/** Whether the owner may still add, remove or change lines and the report's own details. */
export function reportOpen(
  head: Pick<ReportHead, "submittedAt" | "paidOn">,
  lines: Pick<ReportLine, "state">[]
) {
  const state = reportState(head, lines);
  return state === "draft" || state === "returned";
}

export function reportTotals(
  lines: Pick<ReportLine, "amount" | "paidWith">[],
  advance: number
) {
  const total = sumMoney(lines.map(l => l.amount));
  const company = sumMoney(
    lines.filter(l => l.paidWith === "company").map(l => l.amount)
  );
  const personal = sumMoney([total, -company]);
  return {
    total,
    company,
    personal,
    advance,
    /** Below zero the person owes the company the difference. */
    due: sumMoney([personal, -advance]),
  };
}

export function groupTotals<T extends { amount: number }>(
  lines: T[],
  label: (line: T) => string
) {
  const groups = new Map<string, number[]>();
  for (const line of lines) {
    const key = label(line);
    groups.set(key, [...(groups.get(key) ?? []), line.amount]);
  }
  return Array.from(groups, ([name, amounts]) => ({
    name,
    count: amounts.length,
    amount: sumMoney(amounts),
  })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

export type ExpenseCheck = {
  /** null: about the whole report. */
  lineId: number | null;
  kind:
    | "receipt"
    | "duplicate"
    | "period"
    | "future"
    | "late"
    | "uncoded"
    | "purpose";
  text: string;
};

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const sameSpend = (
  l: Pick<ReportLine, "expenseDate" | "amount" | "vendor">
) => {
  const vendor = l.vendor?.trim().toLowerCase();
  return vendor ? `${l.expenseDate}|${cents(l.amount)}|${vendor}` : null;
};

/** Miles and days are figured from a rate, so there is nothing to photograph. */
export const receiptExpected = (
  l: Pick<ReportLine, "unit" | "amount" | "codeName">
) =>
  !isExpenseUnit(l.unit) &&
  (l.amount >= RECEIPT_FROM || /lodging|hotel|motel/i.test(l.codeName ?? ""));

/**
 * What a careful bookkeeper would ask about. These never block a report: the person sees them before
 * submitting and the approver sees the same list.
 */
export function reportChecks(
  head: ReportHead,
  lines: ReportLine[],
  /** The day to judge lateness from: when it was submitted, or today for a draft. */
  asOf: string,
  /** The same person's expenses that are not on this report, to catch one claimed twice. */
  others: Pick<ReportLine, "expenseDate" | "amount" | "vendor">[] = []
): ExpenseCheck[] {
  const out: ExpenseCheck[] = [];
  const elsewhere = new Set(others.map(sameSpend).filter(Boolean));
  const seen = new Set<string>();
  for (const l of lines) {
    const add = (kind: ExpenseCheck["kind"], text: string) =>
      out.push({ lineId: l.id, kind, text });
    if (receiptExpected(l) && !l.receiptUrl)
      add(
        "receipt",
        l.noReceiptReason ? `No receipt: ${l.noReceiptReason}` : "No receipt"
      );
    const key = sameSpend(l);
    if (key && seen.has(key))
      add("duplicate", "Same date, vendor and amount as another line");
    else if (key && elsewhere.has(key))
      add(
        "duplicate",
        "Same date, vendor and amount as an expense off this report"
      );
    if (key) seen.add(key);
    if (l.expenseDate > asOf) add("future", "Dated in the future");
    else if (daysBetween(l.expenseDate, asOf) > LATE_AFTER_DAYS)
      add("late", `Turned in more than ${LATE_AFTER_DAYS} days after it`);
    if (l.expenseDate < head.periodStart || l.expenseDate > head.periodEnd)
      add("period", "Outside the report's dates");
    if (!l.expenseCodeId) add("uncoded", "No expense code");
    if (!l.description?.trim() && !head.purpose?.trim())
      add("purpose", "No description or business purpose");
  }
  return out;
}
