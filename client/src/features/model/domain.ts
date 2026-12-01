/**
 * Model (SteelBuild docs/model/01-plan.md): the framing read from the register's drawings, piece by piece. Record
 * cleaning and pure rules here — no React, no window, no tRPC — so the tests load this file directly.
 * Ported from SteelBuild src/modules/model/domain.js (MD).
 *
 * A read: one per sheet revision page (server table model_reads): what the reader (reader.ts) found there — each
 * piece's kind, mark, size, the line it is on (page units, as the viewer draws), its length and what its ends land on —
 * plus the page's scale and grid lines, the labels it couldn't place, the pieces it set aside as another view, and each
 * piece's review: needs review (auto), accepted (ok), fixed (edit), added by hand (add) or rejected (no).
 * Settings: one per job — the lift allowance, base elevation and the joist weights from the supplier's joist list.
 * Pieces stay in the page units of the sheet they came from; lists, weights and totals are worked out from them.
 *
 * This app has no piece-mark daily-log stages, so nothing here colours or counts pieces by a logged erection stage
 * (SteelBuild's MD.stages / logOf); pieces are grouped by review state and by the sheet's erection sequence instead.
 */
import {
  MD_CORE,
  type Kind,
  type PieceState,
  type Line4,
  type Piece,
  type ReadData,
  type Settings,
  type RevLite,
  type SheetLite,
  type ReadRec,
  STATES,
  MAX,
  FIELD_MAX,
} from "./domainCore";
export { STATES, MAX, FIELD_MAX, PAGES } from "./domainCore";
export type {
  Kind,
  PieceState,
  Line4,
  Piece,
  ReadData,
  Settings,
  RevLite,
  SheetLite,
  ReadRec,
} from "./domainCore";

export const MD = {
  STATES,
  ...MD_CORE,
  /**
   * The reads of each sheet's current revision (MD.curRev), page by page, and the sheets with a drawing and no read of
   * their current revision (old: an older revision was read; pdf: the current revision has a PDF to read).
   */
  reads: (sheets: SheetLite[], recs: ReadRec[]) => {
    const out: { x: SheetLite; r: ReadRec }[] = [],
      unread: {
        x: SheetLite;
        cur: RevLite;
        pdf: boolean;
        old: number | null;
      }[] = [];
    sheets.forEach(x => {
      const cur = MD.curRev(x);
      if (!cur) return;
      const mine = recs
        .filter(r => r.sid === x.id && r.rev === cur.n)
        .sort((a, b) => a.pg - b.pg);
      if (mine.length) mine.forEach(r => out.push({ x, r }));
      else {
        const older = recs
          .filter(r => r.sid === x.id)
          .sort((a, b) => b.rev - a.rev)[0];
        unread.push({ x, cur, pdf: !!cur.pdf, old: older ? older.rev : null });
      }
    });
    return { reads: out, unread };
  },
  /** Every live piece of the project's current reads, one row each, with its weight. */
  rows: (sheets: SheetLite[], recs: ReadRec[], cfg: Settings): Row[] => {
    const { reads } = MD.reads(sheets, recs),
      out: Row[] = [];
    reads.forEach(({ x, r }) =>
      r.pcs.filter(MD.live).forEach(p => {
        const w = MD.weight(p, cfg);
        out.push({
          key: r.key + "/" + p.id,
          rid: r.key,
          pid: p.id,
          sid: x.id,
          sheet: x.sheet,
          seq: x.seq,
          rev: r.rev,
          pg: r.pg,
          lvl: r.lvl,
          k: p.k,
          mark: p.mark,
          size: p.size,
          desc: p.desc || "",
          len: p.len,
          lb: w ? w.lb : null,
          approx: !!(w && w.approx),
          st: p.st,
          via: p.via,
          ends: p.ends,
          a: p.a,
        });
      })
    );
    return out;
  },
  /** Piece marks on the drawings read for a project (upper case). */
  marks: (sheets: SheetLite[], recs: ReadRec[]) => {
    const s = new Set<string>();
    MD.reads(sheets, recs).reads.forEach(({ r }) =>
      r.pcs.filter(MD.live).forEach(p => {
        if (p.mark) s.add(p.mark.toUpperCase());
        if (p.k === "joist" && p.size) s.add(p.size.toUpperCase());
      })
    );
    return s;
  },
  /** Totals: pieces, weight known, tons, needing review; by size (heaviest total first) and by sheet (in sheet order). */
  totals: (rows: Row[]) => {
    const by = new Map<string, SizeTotal>(),
      bs = new Map<number, SheetTotal>();
    let lb = 0,
      known = 0,
      review = 0;
    rows.forEach(r => {
      const k = r.size || "(no size)",
        t = by.get(k) || { size: k, n: 0, ft: 0, lb: 0, unknown: 0 };
      const s = bs.get(r.sid) || {
        sid: r.sid,
        sheet: r.sheet,
        n: 0,
        ft: 0,
        lb: 0,
        unknown: 0,
        review: 0,
      };
      t.n++;
      s.n++;
      t.ft += r.len || 0;
      s.ft += r.len || 0;
      if (r.lb != null) {
        t.lb += r.lb;
        s.lb += r.lb;
        lb += r.lb;
        known++;
      } else {
        t.unknown++;
        s.unknown++;
      }
      if (r.st === "auto") {
        review++;
        s.review++;
      }
      by.set(k, t);
      bs.set(r.sid, s);
    });
    return {
      n: rows.length,
      lb,
      tons: lb / 2000,
      known,
      review,
      sizes: [...by.values()].sort(
        (a, b) => b.lb - a.lb || a.size.localeCompare(b.size)
      ),
      sheets: [...bs.values()].sort((a, b) =>
        a.sheet.localeCompare(b.sheet, undefined, { numeric: true })
      ),
    };
  },
  /**
   * Suggestions for the mark being typed last in a pieces field (text: the whole field): marks starting with it, with
   * their sheet and grid ends; every mark on a sheet when it names one; every mark with an end on a grid line when it
   * names one. → [{ l, add: [marks] }], at most 8; marks already in the field are left out.
   */
  suggest: (sheets: SheetLite[], recs: ReadRec[], text: string) => {
    const s = String(text || ""),
      m = /([^,\s]+)$/.exec(s);
    if (!m) return [];
    const tok = m[1].toUpperCase(),
      have = new Set(
        s
          .slice(0, m.index)
          .split(/[,\s]+/)
          .map(t => t.toUpperCase())
          .filter(Boolean)
      );
    const byMark = new Map<
        string,
        { sheet: string; size: string; ends: string[] }
      >(),
      bySheet = new Map<string, { sheet: string; marks: Set<string> }>(),
      byGrid = new Map<string, { grid: string; marks: Set<string> }>(),
      norm = (t: string) =>
        String(t || "")
          .toUpperCase()
          .replace(/[\s._-]/g, "");
    MD.reads(sheets, recs).reads.forEach(({ x, r }) =>
      r.pcs.filter(MD.live).forEach(p => {
        const k = String(
          p.mark || (p.k === "joist" ? p.size : "") || ""
        ).toUpperCase();
        if (!k) return;
        if (!byMark.has(k))
          byMark.set(k, {
            sheet: x.sheet,
            size: p.mark ? p.size : "",
            ends: (p.ends || []).map(e => (e || []).join("/")).filter(Boolean),
          });
        const sh = bySheet.get(norm(x.sheet)) || {
          sheet: x.sheet,
          marks: new Set<string>(),
        };
        sh.marks.add(k);
        bySheet.set(norm(x.sheet), sh);
        (p.ends || []).forEach(e =>
          (e || []).forEach(g => {
            const gk = norm(g || "");
            if (!gk || !g) return;
            const gg = byGrid.get(gk) || { grid: g, marks: new Set<string>() };
            gg.marks.add(k);
            byGrid.set(gk, gg);
          })
        );
      })
    );
    const out: { l: string; add: string[] }[] = [],
      fresh = (set: Set<string>) => [...set].filter(k => !have.has(k)).sort();
    const sh = bySheet.get(norm(tok));
    if (sh && fresh(sh.marks).length)
      out.push({
        l: "All " + fresh(sh.marks).length + " marks on " + sh.sheet,
        add: fresh(sh.marks),
      });
    const g = byGrid.get(norm(tok));
    if (g && fresh(g.marks).length)
      out.push({
        l: "All " + fresh(g.marks).length + " marks at grid " + g.grid,
        add: fresh(g.marks),
      });
    [...byMark.keys()]
      .filter(k => k.startsWith(tok) && k !== tok && !have.has(k))
      .sort()
      .slice(0, 8 - out.length)
      .forEach(k => {
        const o = byMark.get(k)!;
        out.push({
          l: [k, o.size, o.sheet, o.ends.join("–")].filter(Boolean).join(" · "),
          add: [k],
        });
      });
    return out.slice(0, 8);
  },
  /** A pieces field's hint: marks typed that no drawing read for the project has (a typo or a sheet not read). */
  pieceHint: (sheets: SheetLite[], recs: ReadRec[], text: string) => {
    const known = MD.marks(sheets, recs);
    if (!known.size) return "";
    const typed = String(text || "")
      .split(/[,\s]+/)
      .map(t => t.trim().toUpperCase())
      .filter(Boolean);
    const unknown = [...new Set(typed.filter(t => !known.has(t)))];
    if (unknown.length)
      return (
        "Not on the drawings read for this project: " +
        unknown.slice(0, 8).join(", ") +
        (unknown.length > 8 ? " and " + (unknown.length - 8) + " more" : "") +
        ". Check the mark."
      );
    return typed.length
      ? "All on the drawings read for this project."
      : known.size +
          " piece marks are on the drawings read for this project. Leave blank for an aggregate quantity.";
  },
  /** The joist weights typed one per line ("T12 1950" or "T12, 1,950 lb") → [{ mark, lb }] and the lines it couldn't read. */
  parseJw: (text: string) => {
    const out: { mark: string; lb: number }[] = [],
      bad: string[] = [];
    String(text || "")
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .forEach(l => {
        const m =
          /^([A-Za-z0-9-]{1,24})[\s,;:=\t]+([\d,]+(?:\.\d+)?)\s*(?:lbs?|#)?$/i.exec(
            l
          );
        if (m && +m[2].replace(/,/g, "") > 0)
          out.push({ mark: m[1].toUpperCase(), lb: +m[2].replace(/,/g, "") });
        else bad.push(l);
      });
    const seen = new Set<string>();
    return {
      jw: out
        .filter(x => (seen.has(x.mark) ? false : (seen.add(x.mark), true)))
        .slice(0, MAX.jw),
      bad,
    };
  },
  /** The piece list as CSV rows (header first). seqName: a sequence's name from its id. */
  csvRows: (rows: Row[], seqName: (seq: string) => string = s => s) => [
    [
      "Sheet",
      "Rev",
      "Page",
      "Sequence",
      "Level",
      "Mark",
      "Size",
      "Description",
      "Kind",
      "Length (ft)",
      "Length",
      "Weight (lb)",
      "Weight approximate",
      "Review",
      "Ends",
    ],
    ...rows.map(r => [
      r.sheet,
      r.rev,
      r.pg,
      r.seq ? seqName(r.seq) : "",
      r.lvl,
      r.mark,
      r.size,
      r.desc || "",
      r.k,
      r.len ? Math.round(r.len * 1000) / 1000 : "",
      MD.feet(r.len),
      r.lb == null ? "" : r.lb,
      r.approx ? "yes" : "",
      STATES[r.st],
      (r.ends || []).map(e => e.filter(Boolean).join(" ")).join(" | "),
    ]),
  ],
};

export type Row = {
  key: string;
  rid: string;
  pid: string;
  sid: number;
  sheet: string;
  seq: string;
  rev: number;
  pg: number;
  lvl: string;
  k: Kind;
  mark: string;
  size: string;
  /** the callout's description text (e.g. "CANOPY FRAME"), when the drawing gives one */
  desc?: string;
  len: number;
  lb: number | null;
  approx: boolean;
  st: PieceState;
  via: Piece["via"];
  ends: (string | null)[][];
  a: Line4;
};
export type SizeTotal = {
  size: string;
  n: number;
  ft: number;
  lb: number;
  unknown: number;
};
export type SheetTotal = {
  sid: number;
  sheet: string;
  n: number;
  ft: number;
  lb: number;
  unknown: number;
  review: number;
};

// ---------- review: changes to one read's data (pure; the caller saves with the read's version) ----------
export type Who = { by?: number; at: string };
const stamp = (w: Who) => ({ at: w.at, ...(w.by != null ? { by: w.by } : {}) });
const plural = (n: number, one: string, many?: string) =>
  n.toLocaleString("en-US") + " " + (n === 1 ? one : many || one + "s");
export { plural };

export const REVIEW = {
  /**
   * Set the review state of pieces: ok (accept), no (reject), auto (back to needs review). An accepted, fixed or added
   * piece is not "accepted" again. → the new data and the history line, or null when nothing changes.
   */
  setState: (
    d: ReadData,
    ids: string[],
    st: "ok" | "no" | "auto",
    who: Who
  ) => {
    const want = new Set(ids),
      hits = (p: Piece) =>
        want.has(p.id) && p.st !== st && !(st === "ok" && MD.accepted(p));
    const hit = d.pcs.filter(hits);
    if (!hit.length) return null;
    const verb = {
      ok: "Accepted",
      no: "Rejected",
      auto: "Back to needs review",
    }[st];
    return {
      data: {
        ...d,
        pcs: d.pcs.map(p => (hits(p) ? { ...p, st, ...stamp(who) } : p)),
      },
      summary:
        verb +
        ": " +
        (hit.length === 1 ? MD.pieceName(hit[0]) : plural(hit.length, "piece")),
      n: hit.length,
    };
  },
  /** An end dragged to where it really is: its length worked out again, the piece counts as fixed (added stays added). */
  moveEnd: (d: ReadData, pid: string, a: readonly number[], who: Who) => {
    const p = d.pcs.find(q => q.id === pid);
    if (!p) return null;
    const a2 = a.map(n => Math.round(n * 100) / 100) as Line4,
      len = MD.lenOf(a2, d.ppf);
    return {
      data: {
        ...d,
        pcs: d.pcs.map(q =>
          q.id === pid
            ? {
                ...q,
                a: a2,
                len,
                st: q.st === "add" ? ("add" as const) : ("edit" as const),
                ...stamp(who),
              }
            : q
        ),
      },
      summary:
        "Moved an end: " +
        MD.pieceName(p) +
        (d.ppf ? ", " + MD.feet(p.len) + " → " + MD.feet(len) : ""),
      len,
    };
  },
  /** A piece fixed: its kind, mark, size and note; it counts as fixed (added stays added). */
  fix: (d: ReadData, pid: string, f: PieceFields, who: Who) => {
    const p = d.pcs.find(q => q.id === pid);
    if (!p) return null;
    const g = cleanFields(f),
      was = MD.pieceName(p);
    return {
      data: {
        ...d,
        pcs: d.pcs.map(q =>
          q.id === pid
            ? {
                ...q,
                k: g.k,
                mark: g.mark,
                size: g.size,
                note: g.note || undefined,
                st: q.st === "add" ? ("add" as const) : ("edit" as const),
                ...stamp(who),
              }
            : q
        ),
      },
      summary:
        "Fixed: " +
        was +
        (MD.pieceName(g) !== was ? " → " + MD.pieceName(g) : ""),
    };
  },
  /**
   * A piece drawn by hand (Draw missed piece, or Place for a label the reader couldn't place, which then leaves that
   * list). d: the page's read, or null when it has none (a scan, or a sheet nobody read): one is started with the page
   * size and the viewer's scale (ppf, 0 when none). id: a new piece id.
   */
  add: (
    d: ReadData | null,
    ctx: {
      a: readonly number[];
      w: number;
      h: number;
      ppf: number;
      place?: Placing | null;
    },
    f: PieceFields,
    id: string,
    who: Who
  ): { error: string } | { data: ReadData; summary: string; piece: Piece } => {
    if (d && d.pcs.length >= MAX.pcs)
      return {
        error:
          "This page already has " +
          MAX.pcs +
          " pieces, the most one page holds.",
      };
    const base: ReadData = d || {
      ...MD.clean({ w: ctx.w, h: ctx.h, ppf: ctx.ppf }),
      sl: ctx.ppf ? "the viewer’s scale" : "",
    };
    const g = cleanFields(f),
      a = ctx.a.map(n => Math.round(n * 100) / 100) as Line4;
    const place = ctx.place,
      i = place ? base.left.findIndex(u => sameLabel(u, place)) : -1;
    // a placed label keeps the description the reader found with it (the label then leaves the not-placed list)
    const desc = i >= 0 ? base.left[i].desc : undefined;
    // the page's read scale when it has one, else the viewer's
    const pc: Piece = {
      id,
      k: g.k,
      mark: g.mark,
      size: g.size,
      a,
      len: MD.lenOf(a, base.ppf || ctx.ppf),
      ends: [[], []],
      via: "hand",
      st: "add",
      ...stamp(who),
      ...(g.note ? { note: g.note } : {}),
      ...(desc ? { desc } : {}),
    };
    return {
      data: {
        ...base,
        pcs: [...base.pcs, pc],
        ...(i >= 0 ? { left: base.left.filter((_, j) => j !== i) } : {}),
      },
      summary:
        (d
          ? place
            ? "Placed by hand (a label the reader couldn’t place): "
            : "Added by hand: "
          : "Started by hand (not read): ") + MD.pieceName(pc),
      piece: pc,
    };
  },
  /** A page's level and top-of-steel elevation set by hand. */
  setLevel: (d: ReadData, lvl: string, tos: number | null) => ({
    data: {
      ...d,
      lvl: lvl.trim().slice(0, 30),
      lvlBy: "hand" as const,
      tos,
      tosBy: "hand" as const,
    },
    summary:
      "Level set: " +
      (lvl.trim() || "none") +
      ", top of steel " +
      (tos == null ? "not known" : elevText(tos)),
  }),
};
export type PieceFields = {
  k: Kind | string;
  mark: string;
  size: string;
  note?: string;
};
export type Placing = {
  label: string;
  mark: string;
  k: Kind;
  x: number;
  y: number;
};
const sameLabel = (u: Placing, q: Placing) =>
  u.label === q.label && u.mark === q.mark && u.x === q.x && u.y === q.y;
/** A piece form's values as stored: kind, mark and size upper case without spaces in the size, capped. */
export const cleanFields = (f: PieceFields) => ({
  k: (f.k === "joist" ? "joist" : "beam") as Kind,
  mark: String(f.mark || "")
    .trim()
    .toUpperCase()
    .slice(0, FIELD_MAX.mark),
  size: String(f.size || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .slice(0, FIELD_MAX.size),
  note: String(f.note || "")
    .trim()
    .slice(0, FIELD_MAX.note),
});
/** an elevation as drawings write it: 13'-6", 0'-0", -2'-0"; '' when not known */
export const elevText = (v: number | null | undefined) =>
  v == null
    ? ""
    : v === 0
      ? "0'-0\""
      : (v < 0 ? "-" : "") + MD.feet(Math.abs(v));
