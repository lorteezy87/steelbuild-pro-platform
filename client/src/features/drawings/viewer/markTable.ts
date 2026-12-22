/** The markup table's rows: search, filters, sorting, totals and CSV. */
import { MARK_STATUSES, MARK_STATUS_NAMES } from "@shared/marks";
import { feet } from "./callouts";
import {
  KIND_NAMES,
  measureText,
  polyArea,
  runLength,
  sqft,
  toPage,
  type Mark,
} from "./marks";

export type MarkRow = {
  mark: Mark;
  type: string;
  status: string;
  text: string;
  /** what a measuring markup reads; "" when it isn't one, null when its page hasn't been opened */
  measure: string | null;
  /** feet, square feet or a count, for sorting and totals */
  amount: number | null;
  who: string;
  when: string;
};
export type PageScale = { W: number; H: number; fpu: number | null };
export type SortKey =
  | "label"
  | "type"
  | "status"
  | "text"
  | "measure"
  | "page"
  | "who"
  | "when";
export type TableFilter = { q: string; status: string; type: string };

export function markRow(
  m: Mark,
  at: PageScale | null,
  who: (id: number | null) => string,
  when: (d: Date) => string
): MarkRow {
  let measure: string | null = "",
    amount: number | null = null;
  if (m.kind === "count") {
    amount = m.points.length;
    measure = String(amount);
  } else if (m.kind === "length" || m.kind === "area") {
    if (!at) measure = null;
    else if (!at.fpu) measure = "No scale";
    else {
      const pts = toPage(m.points, at.W, at.H);
      measure = measureText(m.kind, pts, at.fpu);
      amount =
        m.kind === "length"
          ? runLength(pts) * at.fpu
          : polyArea(pts) * at.fpu * at.fpu;
    }
  }
  return {
    mark: m,
    type: KIND_NAMES[m.kind] ?? m.kind,
    status: MARK_STATUS_NAMES[m.status],
    text: (m.note ?? "").replace(/\s*\n\s*/g, " · "),
    measure,
    amount,
    who: who(m.createdBy),
    when: when(m.createdAt),
  };
}

export function filterRows(rows: MarkRow[], f: TableFilter): MarkRow[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(r => {
    if (f.status && r.mark.status !== f.status) return false;
    if (f.type && r.mark.kind !== f.type) return false;
    const hay = [r.mark.label, r.type, r.status, r.text, r.who]
      .join(" ")
      .toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

export function sortRows(
  rows: MarkRow[],
  key: SortKey,
  down: boolean
): MarkRow[] {
  const val = (r: MarkRow): string | number => {
    switch (key) {
      case "label":
        return Number(r.mark.label?.slice(1) ?? Infinity);
      case "measure":
        return r.amount ?? -1;
      case "page":
        return r.mark.rev * 1000 + r.mark.page;
      case "when":
        return r.mark.createdAt.getTime();
      case "status":
        return MARK_STATUSES.indexOf(r.mark.status);
      default:
        return r[key].toLowerCase();
    }
  };
  const sign = down ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = val(a),
      y = val(b);
    return (x < y ? -1 : x > y ? 1 : a.mark.id - b.mark.id) * sign;
  });
}

/** "Length 40'-0" · Area 200 sq ft · Count 12" over the rows given. */
export function totals(rows: MarkRow[]): string {
  const sum = (kind: string, say: (n: number) => string) => {
    const of = rows.filter(r => r.mark.kind === kind && r.amount != null);
    return of.length ? say(of.reduce((a, r) => a + r.amount!, 0)) : null;
  };
  return [
    sum("length", n => `Length ${feet(n)}`),
    sum("area", n => `Area ${sqft(n)}`),
    sum("count", n => `Count ${n}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 2026-12-21, which a spreadsheet sorts and reads the same everywhere. */
const dayOf = (at: Date | string) => {
  const d = new Date(at),
    two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

export const csvRows = (rows: MarkRow[], sheet: string) => [
  [
    "Sheet",
    "No.",
    "Type",
    "Status",
    "Text",
    "Measurement",
    "Rev",
    "Page",
    "By",
    "Date",
  ],
  ...rows.map(r => [
    sheet,
    r.mark.label ?? "",
    r.type,
    r.status,
    r.mark.note ?? "",
    r.measure ?? "",
    r.mark.rev,
    r.mark.page,
    r.who,
    dayOf(r.mark.createdAt),
  ]),
];
