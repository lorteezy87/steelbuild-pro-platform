/**
 * Components found (plan §15), pure part: every steel callout the reader identified on each current sheet, grouped by
 * mark, size, description and status (in the model, typical copy, column, other view, not placed, rejected).
 */
import { MD, type ReadRec, type SheetLite } from "./domain";
import { isTypical } from "./autoBuild";

export type FoundStatus =
  | "member"
  | "typical"
  | "rejected"
  | "column"
  | "other"
  | "unplaced";
export type FoundRow = {
  mark: string;
  size: string;
  desc: string;
  status: FoundStatus;
  detail: string;
  n: number;
};
export type FoundSheet = {
  sid: number;
  rev: number;
  sheet: string;
  rows: FoundRow[];
  counts: Record<FoundStatus, number>;
};

export const STATUS_TEXT: Record<FoundStatus, string> = {
  member: "In the model",
  typical: "Typical (copied)",
  rejected: "Rejected",
  column: "Column",
  other: "Other view",
  unplaced: "Not placed",
};
export const ORDER: FoundStatus[] = [
  "member",
  "typical",
  "column",
  "other",
  "unplaced",
  "rejected",
];

/** Pure: group each current read's callouts by mark, size, description and status (pages of one sheet merge). */
export function componentsFound(
  sheets: SheetLite[],
  recs: ReadRec[]
): FoundSheet[] {
  const by = new Map<string, FoundSheet>(),
    idx = new Map<string, FoundRow>();
  for (const { x, r } of MD.reads(sheets, recs).reads) {
    const k = x.id + "/" + r.rev;
    let s = by.get(k);
    if (!s) {
      s = {
        sid: x.id,
        rev: r.rev,
        sheet: x.sheet,
        rows: [],
        counts: {
          member: 0,
          typical: 0,
          rejected: 0,
          column: 0,
          other: 0,
          unplaced: 0,
        },
      };
      by.set(k, s);
    }
    const sheet = s;
    const add = (
      mark: string,
      size: string,
      desc: string | undefined,
      status: FoundStatus,
      detail = ""
    ) => {
      const key = [k, mark, size, desc || "", status, detail].join("\u0001");
      const row = idx.get(key);
      sheet.counts[status]++;
      if (row) row.n++;
      else {
        const nr: FoundRow = {
          mark,
          size,
          desc: desc || "",
          status,
          detail,
          n: 1,
        };
        idx.set(key, nr);
        sheet.rows.push(nr);
      }
    };
    for (const p of r.pcs)
      add(
        p.mark,
        p.size,
        p.desc,
        !MD.live(p) ? "rejected" : isTypical(p) ? "typical" : "member"
      );
    for (const c of r.cols) add(c.mark, c.size, c.desc, "column");
    for (const o of r.aside) add(o.mark, o.label, o.desc, "other", o.view);
    for (const u of r.left) add(u.mark, u.label, u.desc, "unplaced", u.note);
  }
  const out = [...by.values()];
  out.forEach(s =>
    s.rows.sort(
      (a, b) =>
        ORDER.indexOf(a.status) - ORDER.indexOf(b.status) ||
        a.mark.localeCompare(b.mark, "en", { numeric: true }) ||
        a.size.localeCompare(b.size, "en", { numeric: true })
    )
  );
  return out.sort((a, b) =>
    a.sheet.localeCompare(b.sheet, "en", { numeric: true })
  );
}
