/**
 * Schedule of values and pay application math, in the column layout of an AIA G703 / GC continuation sheet:
 *
 *   C scheduled value · D from previous applications · E this period · F materials presently stored
 *   G total completed and stored to date (D+E+F) · % (G/C) · H balance to finish (C−G) · I retainage
 *
 * and the nine-line summary of the cover sheet (G702 style). Pure functions; the server and the screen both use
 * them, so what is saved is what is shown.
 */

export type SovSection = "base" | "change_order";

export type SovLineInput = {
  id: number;
  section: SovSection;
  itemNo: number;
  description: string;
  scheduledValue: number;
};

export type PayAppInput = {
  id: number;
  /** Application number; applications are cumulative in this order. */
  number: number;
  /** Retainage on completed work, percent (5 = 5%). */
  retainagePct: number;
  /** Retainage on stored material, percent. */
  storedRetainagePct: number;
  /** Per SOV line: work completed this period and material presently stored. */
  entries: { sovLineId: number; thisPeriod: number; stored: number }[];
};

export type ContinuationRow = {
  sovLineId: number;
  section: SovSection;
  itemNo: number;
  description: string;
  scheduledValue: number;
  previous: number;
  thisPeriod: number;
  stored: number;
  totalToDate: number;
  /** G / C as a fraction; null when nothing is scheduled on the line. */
  pct: number | null;
  balance: number;
  retainage: number;
  /** Completed and stored exceeds the scheduled value. */
  overbilled: boolean;
};

export type ContinuationTotals = Omit<
  ContinuationRow,
  "sovLineId" | "section" | "itemNo" | "description" | "overbilled"
>;

export type PayAppSummary = {
  /** 1. Original subcontract sum (base lines). */
  originalSum: number;
  /** 2. Net change by change orders (change order lines). */
  changeOrders: number;
  /** 3. Subcontract sum to date. */
  sumToDate: number;
  /** 4. Total completed and stored to date. */
  completedAndStored: number;
  /** 5a. Retainage on completed work. */
  retainageWork: number;
  /** 5b. Retainage on stored material. */
  retainageStored: number;
  /** 5. Total retainage. */
  retainage: number;
  /** 6. Total earned less retainage. */
  earnedLessRetainage: number;
  /** 7. Less previous certificates for payment (line 6 of the prior application). */
  previousCertificates: number;
  /** 8. Current payment due. */
  currentPaymentDue: number;
  /** 9. Balance to finish, including retainage. */
  balanceToFinish: number;
};

export type PayAppSheet = {
  rows: ContinuationRow[];
  base: ContinuationTotals;
  changeOrder: ContinuationTotals;
  grand: ContinuationTotals;
  summary: PayAppSummary;
};

const cents = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
const SECTION_ORDER: Record<SovSection, number> = { base: 0, change_order: 1 };

export function sortSovLines<
  T extends { section: SovSection; itemNo: number; id: number },
>(lines: T[]): T[] {
  return [...lines].sort(
    (a, b) =>
      SECTION_ORDER[a.section] - SECTION_ORDER[b.section] ||
      a.itemNo - b.itemNo ||
      a.id - b.id
  );
}

function totals(rows: ContinuationRow[]): ContinuationTotals {
  const sum = (pick: (row: ContinuationRow) => number) =>
    cents(rows.reduce((total, row) => total + pick(row), 0));
  const scheduledValue = sum(row => row.scheduledValue);
  const totalToDate = sum(row => row.totalToDate);
  return {
    scheduledValue,
    previous: sum(row => row.previous),
    thisPeriod: sum(row => row.thisPeriod),
    stored: sum(row => row.stored),
    totalToDate,
    pct: scheduledValue ? totalToDate / scheduledValue : null,
    balance: sum(row => row.balance),
    retainage: sum(row => row.retainage),
  };
}

/** Line 6 (total earned less retainage) of one application, from everything billed up to and including it. */
function earnedLessRetainage(apps: PayAppInput[], upTo: PayAppInput): number {
  let work = 0;
  let stored = 0;
  for (const app of apps) {
    if (app.number > upTo.number) continue;
    for (const entry of app.entries) work += entry.thisPeriod;
  }
  for (const entry of upTo.entries) stored += entry.stored;
  const retainage =
    cents((work * upTo.retainagePct) / 100) +
    cents((stored * upTo.storedRetainagePct) / 100);
  return cents(work + stored - retainage);
}

/**
 * The continuation sheet and summary for one application. `apps` is every application on the job (any order);
 * earlier numbers feed column D and line 7. Lines added to the SOV after an application simply show zero on it.
 */
export function computePayApp(
  lines: SovLineInput[],
  apps: PayAppInput[],
  appId: number
): PayAppSheet {
  const app = apps.find(candidate => candidate.id === appId);
  if (!app) throw new Error("Pay application not found");
  const earlier = apps.filter(candidate => candidate.number < app.number);
  const previousByLine = new Map<number, number>();
  for (const prior of earlier) {
    for (const entry of prior.entries)
      previousByLine.set(
        entry.sovLineId,
        (previousByLine.get(entry.sovLineId) ?? 0) + entry.thisPeriod
      );
  }
  const current = new Map(app.entries.map(entry => [entry.sovLineId, entry]));
  const rows = sortSovLines(lines).map((line): ContinuationRow => {
    const previous = cents(previousByLine.get(line.id) ?? 0);
    const thisPeriod = cents(current.get(line.id)?.thisPeriod ?? 0);
    const stored = cents(current.get(line.id)?.stored ?? 0);
    const totalToDate = cents(previous + thisPeriod + stored);
    return {
      sovLineId: line.id,
      section: line.section,
      itemNo: line.itemNo,
      description: line.description,
      scheduledValue: cents(line.scheduledValue),
      previous,
      thisPeriod,
      stored,
      totalToDate,
      pct: line.scheduledValue ? totalToDate / line.scheduledValue : null,
      balance: cents(line.scheduledValue - totalToDate),
      retainage: cents(
        ((previous + thisPeriod) * app.retainagePct) / 100 +
          (stored * app.storedRetainagePct) / 100
      ),
      overbilled: totalToDate > cents(line.scheduledValue) + 0.005,
    };
  });
  const base = totals(rows.filter(row => row.section === "base"));
  const changeOrder = totals(
    rows.filter(row => row.section === "change_order")
  );
  const grand = totals(rows);

  const work = cents(grand.previous + grand.thisPeriod);
  const retainageWork = cents((work * app.retainagePct) / 100);
  const retainageStored = cents((grand.stored * app.storedRetainagePct) / 100);
  const retainage = cents(retainageWork + retainageStored);
  const earned = cents(grand.totalToDate - retainage);
  const prior = earlier.length
    ? earlier.reduce((latest, candidate) =>
        candidate.number > latest.number ? candidate : latest
      )
    : null;
  const previousCertificates = prior ? earnedLessRetainage(apps, prior) : 0;
  const sumToDate = cents(base.scheduledValue + changeOrder.scheduledValue);
  return {
    rows,
    base,
    changeOrder,
    // Column I on the sheet totals to line 5; use the summary figure so the two always agree to the cent.
    grand: { ...grand, retainage },
    summary: {
      originalSum: base.scheduledValue,
      changeOrders: changeOrder.scheduledValue,
      sumToDate,
      completedAndStored: grand.totalToDate,
      retainageWork,
      retainageStored,
      retainage,
      earnedLessRetainage: earned,
      previousCertificates,
      currentPaymentDue: cents(earned - previousCertificates),
      balanceToFinish: cents(sumToDate - earned),
    },
  };
}

/** This-period dollars that bring a line to `pctToDate` (0–100) complete, given what is already on it. */
export function thisPeriodForPercent(
  scheduledValue: number,
  previous: number,
  stored: number,
  pctToDate: number
): number {
  return cents((scheduledValue * pctToDate) / 100 - previous - stored);
}

/**
 * Lines pasted from a spreadsheet: one per row, description then value, separated by a tab (Excel copy) or
 * by the last run of spaces before the number. "$", thousands commas and a leading item number are accepted.
 */
export function parsePastedSovLines(text: string): {
  lines: { description: string; scheduledValue: number }[];
  skipped: string[];
} {
  const lines: { description: string; scheduledValue: number }[] = [];
  const skipped: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const row = raw.trim();
    if (!row) continue;
    const cells = row.includes("\t")
      ? row
          .split("\t")
          .map(cell => cell.trim())
          .filter(Boolean)
      : null;
    let description = "";
    let valueText = "";
    if (cells && cells.length >= 2) {
      // Leading item number, then description, then the first money-looking cell after it.
      const start = /^\d{1,3}$/.test(cells[0]) && cells.length >= 3 ? 1 : 0;
      description = cells[start];
      valueText = cells.slice(start + 1).find(cell => /\d/.test(cell)) ?? "";
    } else {
      const match = row.match(
        /^(?:\d{1,3}[.)]?\s+)?(.*?)[\s:]+\(?\$?\s*(-?[\d,]+(?:\.\d{1,2})?)\)?$/
      );
      if (match) [, description, valueText] = match;
    }
    const value = Number(valueText.replace(/[$,\s]/g, ""));
    if (!description || !valueText || !Number.isFinite(value) || value < 0) {
      skipped.push(row.slice(0, 80));
      continue;
    }
    lines.push({
      description: description.slice(0, 300),
      scheduledValue: cents(value),
    });
  }
  return { lines, skipped };
}
