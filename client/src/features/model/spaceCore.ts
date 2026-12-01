/**
 * Model, phase 2 (SteelBuild docs/model/01-plan.md): each read's level and top-of-steel elevation, the sheets placed on
 * one plan by their shared grid lines, the pieces and columns in 3D (feet: x east, y north, z up), their colours, and
 * progress by level and sequence. Pure — no page code; the 3D view is View3D.tsx. Ported from SteelBuild
 * src/modules/model/space.js (MS).
 *
 * This app has no piece-mark daily-log stages, so pieces are coloured by their review state (needs review, accepted or
 * fixed, added by hand) instead of the furthest logged erection stage, and progress counts review, not erection.
 */
import {
  type Kind,
  type Line4,
  type PieceState,
  type ReadRec,
  type SheetLite,
} from "./domain";
import {
  ROLE_TEXT,
  notPlacedByTitle,
  type AutoPlan,
  type AutoRead,
  type AutoView,
} from "@shared/autoModel";

/** Feet from an elevation as drawings write it: 13'-6", (+) 13'-6, -2'-0", 13'-6 1/2", or plain decimal feet (13.5). */
export const FT = (s: unknown): number | null => {
  const t = String(s == null ? "" : s).trim();
  if (!t) return null;
  if (/^[+-]?\d+(\.\d+)?$/.test(t)) return +t;
  const m =
    /(\(\s*[+-]\s*\)|[+-])?\s*(\d{1,4})\s*'\s*-?\s*(?:(\d{1,2})(?:\s+(\d{1,2})\s*\/\s*(\d{1,2}))?)?/.exec(
      t
    );
  if (!m) return null;
  const v =
    +m[2] + ((m[3] ? +m[3] : 0) + (m[4] && +m[5] ? +m[4] / +m[5] : 0)) / 12;
  return Math.round((m[1] && m[1].includes("-") ? -v : v) * 10000) / 10000;
};

// A top-of-steel note: T.O.STEEL EL. 13'-6" (U.N.O.), T.O.S. EL.= (+) 13'-6, TOS EL. 28'-9, T.O.STEEL EL.(+)= 13'-8''. The
// note that defines the abbreviation ("T.O.STEEL INDICATES TOP OF STEEL") has no number and is not one. 1: sign, 2: value.
export const TOS =
  /\bT\.?\s*O\.?\s*(?:STEEL|STL|S)\b\.?\s*(?:EL(?:EV)?\.?)?\s*[=:]?\s*(\(\s*[+\-\u00b1]\s*\)|[+\-\u00b1])?\s*[=:]?\s*(\d{1,4}\s*'\s*-?\s*(?:\d{1,2}(?:\s+\d{1,2}\s*\/\s*\d{1,2})?)?)/i;

/** The elevation in a top-of-steel note, feet, or null. */
export const tosValue = (s: string): number | null => {
  const m = TOS.exec(s || "");
  if (!m) return null;
  const v = FT(m[2]);
  return v == null ? null : m[1] && m[1].includes("-") ? -v : v;
};

/** Why a read without grid lines is not in the model until the Auto builder has placed it. */
export const NO_GRIDS = "no grid lines read — run the Auto builder to place it";

export const autoWhy = (a: AutoRead) =>
  a.role !== "plan" && a.role !== "other"
    ? ROLE_TEXT[a.role]
    : a.views.some(v => v.kind === "plan")
      ? NO_GRIDS
      : "no plan view found on the page";

export const UNO = /\bU\.?\s*N\.?\s*O\b|\bTYP/i;

/** What a piece is coloured by: its review state; columns (no review of their own) have their own colour. */
export type Tone = "auto" | "ok" | "add" | "col";

/** [tone, label, CSS token, fallback hex] */
export const TONES: [Tone, string, string, string][] = [
  ["auto", "Needs review", "--ks-amber", "#e0a100"],
  ["ok", "Accepted / fixed", "--ks-green", "#2f9e44"],
  ["add", "Added by hand", "--ks-blue", "#1c7ed6"],
  ["col", "Column (from its mark)", "--ks-ink-2", "#555c64"],
];

export const SEL_COLOR = ["--ks-orange", "#e8590c"] as const;

export type Shape = {
  t: "I" | "box" | "joist";
  d: number;
  b: number;
  tf?: number;
  tw?: number;
  unknown?: boolean;
};

export type MPiece = {
  key: string;
  rid: string;
  pid: string;
  sid: number;
  sheet: string;
  rev: number;
  pg: number;
  a: Line4;
  g: number;
  lvl: string;
  seq: string;
  k: Kind;
  mark: string;
  /** the drawing's description (FRAME, ANGLE ASM …), when read */
  desc?: string;
  size: string;
  len: number;
  st: PieceState;
  lb: number | null;
  tone: Tone;
  p0: [number, number];
  p1: [number, number];
  z: number;
  endZ?: number;
  noElev: boolean;
  shape: Shape;
};

export type MCol = {
  key: string;
  rid: string;
  sid: number;
  sheet: string;
  g: number;
  lvl: string;
  seq: string;
  mark: string;
  desc?: string;
  size: string;
  xy: [number, number];
  z0: number;
  z1: number;
  stub: boolean;
  tone: Tone;
  shape: Shape;
};

export type Model = {
  pieces: MPiece[];
  cols: MCol[];
  levels: { name: string; tos: number | null }[];
  seqs: string[];
  groups: number;
  unplaced: { rid: string; sheet: string; why: string }[];
  noElev: string[];
};

export type Mesh = {
  pos: Float32Array;
  nrm: Float32Array;
  col: Float32Array;
  lpos: Float32Array;
  lcol: Float32Array;
  boxes: PickBox[];
  lo: number[];
  hi: number[];
};

export type V3 = number[];

export type PickBox = { key: string; c: V3; u: V3; v: V3; w: V3; h: V3 };

export type Palette = Record<Tone | "sel", number[]>;

export type ReadPair = { x: SheetLite; r: ReadRec };

/** Part of MS; spread into it in space.ts. */
export const MS_CORE = {
  // ---------- level and elevation of a read ----------
  /** The sheet's top-of-steel elevation from its notes: the one marked U.N.O. or typical, else the most common. */
  tosOf: (text: { s?: string }[] | null | undefined): number | null => {
    const hits: { v: number; uno: boolean }[] = [];
    (text || []).forEach(t => {
      const v = tosValue(t.s || "");
      if (v != null && Math.abs(v) < 2000)
        hits.push({ v, uno: UNO.test(t.s || "") });
    });
    const pool = hits.some(h => h.uno) ? hits.filter(h => h.uno) : hits;
    if (!pool.length) return null;
    const n = new Map<number, number>();
    pool.forEach(h => n.set(h.v, (n.get(h.v) || 0) + 1));
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  },
  /** The level a sheet shows, from its title: LEVEL-2 or 2ND FLOOR → Level 2; ROOF; MEZZANINE; CANOPY; FOUNDATION. */
  levelOf: (title: string | null | undefined) => {
    const t = String(title || "").toUpperCase();
    let m: RegExpExecArray | null;
    if ((m = /\bLEVEL[\s.#-]*(\d{1,2}|[A-Z])\b/.exec(t)))
      return "Level " + m[1];
    if ((m = /\b(\d{1,2})(?:ST|ND|RD|TH)\s+(?:FLOOR|LEVEL)\b/.exec(t)))
      return "Level " + m[1];
    if (/\bROOF\b/.test(t)) return "Roof";
    if (/\bMEZZ(?:ANINE)?\b/.test(t)) return "Mezzanine";
    if (/\bCANOPY\b/.test(t)) return "Canopy";
    if (/\bFOUNDATION|ANCHOR BOLT|BASE PLATE\b/.test(t)) return "Foundation";
    return "";
  },
  /** What a new read starts with; old: the page's previous read, whose level and elevation set by hand are kept. */
  levelFields: (
    text: { s?: string }[] | null | undefined,
    title: string,
    old?: {
      lvl: string;
      lvlBy: string;
      tos: number | null;
      tosBy: string;
    } | null
  ): {
    lvl: string;
    lvlBy: "" | "read" | "hand";
    tos: number | null;
    tosBy: "" | "read" | "hand";
  } => {
    const tos = MS_CORE.tosOf(text),
      lvl = MS_CORE.levelOf(title);
    return {
      ...(old && old.lvlBy === "hand"
        ? { lvl: old.lvl, lvlBy: "hand" as const }
        : { lvl, lvlBy: lvl ? ("read" as const) : ("" as const) }),
      ...(old && old.tosBy === "hand"
        ? { tos: old.tos, tosBy: "hand" as const }
        : { tos, tosBy: tos != null ? ("read" as const) : ("" as const) }),
    };
  },

  // ---------- placing the sheets on one plan ----------
  /**
   * Where a read's grid lines cross, in plan feet (page y runs down, plan y up): 'A_19|A_G' → [x, y]. Lines closer than
   * 20° to parallel don't make a crossing; crossings far outside the sheet are ignored.
   */
  crossings: (r: {
    grids: { n: string; a: readonly number[] }[];
    ppf: number;
    w?: number;
    h?: number;
  }) => {
    const out = new Map<string, [number, number]>(),
      g = (r.grids || []).filter(q => q.n && q.a),
      ppf = r.ppf;
    if (!(ppf > 0)) return out;
    for (let i = 0; i < g.length; i++)
      for (let j = i + 1; j < g.length; j++) {
        const [x1, y1, x2, y2] = g[i].a,
          [x3, y3, x4, y4] = g[j].a,
          dx1 = x2 - x1,
          dy1 = y2 - y1,
          dx2 = x4 - x3,
          dy2 = y4 - y3,
          den = dx1 * dy2 - dy1 * dx2;
        const l1 = Math.hypot(dx1, dy1),
          l2 = Math.hypot(dx2, dy2);
        if (
          !l1 ||
          !l2 ||
          Math.abs(den) / (l1 * l2) < Math.sin((20 * Math.PI) / 180)
        )
          continue;
        const t = ((x3 - x1) * dy2 - (y3 - y1) * dx2) / den,
          X = x1 + t * dx1,
          Y = y1 + t * dy1;
        if (
          r.w &&
          r.h &&
          (X < -r.w * 0.25 ||
            X > r.w * 1.25 ||
            Y < -r.h * 0.25 ||
            Y > r.h * 1.25)
        )
          continue;
        const k = [
          String(g[i].n).trim().toUpperCase(),
          String(g[j].n).trim().toUpperCase(),
        ]
          .sort()
          .join("|");
        if (!out.has(k)) out.set(k, [X / ppf, -Y / ppf]);
      }
    return out;
  },
  /**
   * Each read's shift onto a common plan: reads are joined when two or more crossings they share agree within a foot
   * (the same orientation and their own scales assumed). Joined reads form a group; a project with separate buildings
   * has more than one. A read without grid lines is placed only by the Auto builder's saved result (auto): each of its plan
   * views at its own shift, in groups after the grid groups. Reads placed by grid lines never use auto.
   * → { at: Map(read key → { dx, dy, g }), views: Map(read key → its views, g counted after the grid groups), groups,
   * unplaced: [{ rid, sheet, why }] }
   */
  place: (reads: ReadPair[], auto?: AutoPlan | null) => {
    const cr = new Map<string, Map<string, [number, number]>>(),
      at = new Map<string, { dx: number; dy: number; g: number }>(),
      unplaced: { rid: string; sheet: string; why: string }[] = [],
      ok: ReadPair[] = [],
      autoOf = new Map((auto?.reads ?? []).map(a => [a.key, a] as const)),
      byAuto: ReadPair[] = [];
    reads.forEach(({ x, r }) => {
      const not = notPlacedByTitle(x.title);
      if (not)
        return void unplaced.push({ rid: r.key, sheet: x.sheet, why: not });
      if (!(r.ppf > 0))
        return void unplaced.push({
          rid: r.key,
          sheet: x.sheet,
          why: "no scale",
        });
      const c = MS_CORE.crossings(r);
      if (c.size < 1) {
        const a = autoOf.get(r.key);
        if (a && a.views.some(v => v.dx != null && v.dy != null && v.g != null))
          return void byAuto.push({ x, r });
        return void unplaced.push({
          rid: r.key,
          sheet: x.sheet,
          why: a ? autoWhy(a) : NO_GRIDS,
        });
      }
      cr.set(r.key, c);
      ok.push({ x, r });
    });
    const shiftTo = (r: ReadRec) => {
      // the best agreeing shift from the reads already placed, or null
      const offs: [number, number, number, string][] = [],
        c = cr.get(r.key)!;
      at.forEach((p, rid) =>
        cr.get(rid)!.forEach((q, k) => {
          const m = c.get(k);
          if (m) offs.push([q[0] + p.dx - m[0], q[1] + p.dy - m[1], p.g, k]);
        })
      );
      let best: { n: number; g: number; dx: number; dy: number } | null = null;
      offs.forEach(o => {
        const near = offs.filter(
            q => q[2] === o[2] && Math.hypot(q[0] - o[0], q[1] - o[1]) < 1
          ),
          keys = new Set(near.map(q => q[3]));
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        if (keys.size >= 2 && (!best || keys.size > best.n))
          best = {
            n: keys.size,
            g: o[2],
            dx: r3(near.reduce((a, q) => a + q[0], 0) / near.length),
            dy: r3(near.reduce((a, q) => a + q[1], 0) / near.length),
          };
      });
      return best as { n: number; g: number; dx: number; dy: number } | null;
    };
    let g = 0,
      left = ok.slice();
    while (left.length) {
      // a new group starts from the read with the most crossings
      const seed = left.slice().sort(
        (a, b) =>
          cr.get(b.r.key)!.size - cr.get(a.r.key)!.size ||
          String(a.x.sheet).localeCompare(String(b.x.sheet), undefined, {
            numeric: true,
          })
      )[0];
      at.set(seed.r.key, { dx: 0, dy: 0, g });
      left = left.filter(o => o !== seed);
      for (let grew = true; grew; ) {
        grew = false;
        left = left.filter(o => {
          const s = shiftTo(o.r);
          if (!s || s.g !== g) return true;
          at.set(o.r.key, { dx: s.dx, dy: s.dy, g });
          grew = true;
          return false;
        });
      }
      g++;
    }
    const views = new Map<string, AutoView[]>();
    byAuto.forEach(({ r }) =>
      views.set(
        r.key,
        autoOf
          .get(r.key)!
          .views.map(v => (v.g != null ? { ...v, g: v.g + g } : v))
      )
    );
    return {
      at,
      views,
      groups: g + (byAuto.length ? auto!.groups : 0),
      unplaced,
    };
  },

  // ---------- the pieces in 3D ----------
  /**
   * A size's section in inches, for drawing (from the nominal size; flanges and walls only roughly): W and similar
   * shapes are I's (depth from the name, flange width from the weight), HSS boxes, joists trusses (depth from the
   * series, 24 in when unknown). Not AISC dimensions — the drawing shows where and how big, not the exact section.
   */
  shape: (p: { k: Kind; size?: string }): Shape => {
    const s = String(p.size || "")
      .toUpperCase()
      .replace(/\s+/g, "");
    // Local helpers keep the worker's geometry graph free of space/domain runtime imports.
    const dimension =
      "(?:\\d+-\\d+/\\d+|\\d+/\\d+|(?:\\d+(?:\\.\\d+)?|\\.\\d+))";
    const value = (text: string): number => {
      const mixed = /^(?:(\d+)-)?(\d+)\/(\d+)$/.exec(text);
      return mixed ? +(mixed[1] || 0) + +mixed[2] / +mixed[3] : Number(text);
    };
    const dims = (prefix: string, count: number) => {
      const match = new RegExp(
        `^(?:${prefix})${Array(count).fill(`(${dimension})`).join("X")}$`
      ).exec(s);
      if (!match) return null;
      const numbers = match.slice(1).map(value);
      return numbers.every(n => n > 0 && Number.isFinite(n)) ? numbers : null;
    };
    if (p.k === "joist") {
      const m = /^(\d{1,3})(?:K|KCS|LH|DLH|G|BG|VG)/.exec(s);
      return { t: "joist", d: m ? +m[1] : 24, b: 4 };
    }
    let dimensions = dims("W|S|M|HP", 2);
    if (dimensions) {
      const [d, lb] = dimensions,
        b =
          lb / d >= 3
            ? Math.min(d * 1.02, Math.max(Math.sqrt(lb), d * 0.9))
            : Math.max(3.5, Math.min(d * 0.75, Math.sqrt(lb)));
      return {
        t: "I",
        d,
        b,
        tf: Math.max(0.3, Math.min(1.5, lb / (b * 9))),
        tw: Math.max(0.25, Math.min(1, lb / (d * 9))),
      };
    }
    if ((dimensions = dims("C|MC", 2)))
      return {
        t: "I",
        d: dimensions[0],
        b: Math.max(2, dimensions[0] * 0.3),
        tf: 0.4,
        tw: 0.3,
      };
    if ((dimensions = dims("WT|MT|ST", 2))) {
      const [d, lb] = dimensions,
        b = Math.max(d * 0.6, Math.min(d, Math.sqrt(lb)));
      return {
        t: "box",
        d,
        b,
        tf: Math.min(d / 3, Math.max(0.2, lb / (b * 9))),
        tw: Math.min(b / 3, Math.max(0.2, lb / (d * 9))),
      };
    }
    if ((dimensions = dims("HSS", 3))) {
      const [d, b, wall] = dimensions;
      if (wall < Math.min(d, b) / 2)
        return { t: "box", d, b, tf: wall, tw: wall };
    }
    if ((dimensions = dims("HSS", 2))) {
      const [d, wall] = dimensions;
      if (wall < d / 2) return { t: "box", d, b: d, tf: wall, tw: wall };
    }
    // reads by reader v4 dropped a split wall fraction ("HSS6X6X"): keep the tube's outline with a nominal 1/4 in wall
    const legacyTube = new RegExp(`^HSS(${dimension})X(${dimension})X$`).exec(
      s
    );
    if (legacyTube) {
      const d = value(legacyTube[1]),
        b = value(legacyTube[2]);
      if (d > 0 && b > 0 && Number.isFinite(d) && Number.isFinite(b))
        return {
          t: "box",
          d,
          b,
          tf: Math.min(0.25, Math.min(d, b) / 4),
          tw: Math.min(0.25, Math.min(d, b) / 4),
        };
    }
    if ((dimensions = dims("L|2L", 3))) {
      const [d, leg, wall] = dimensions;
      if (wall < Math.min(d, leg))
        return {
          t: "box",
          d,
          b: s.startsWith("2L") ? leg * 2 + 0.375 : leg,
          tf: wall,
          tw: wall,
        };
    }
    // a plate callout may give its length too ("PL1/2X6X12"): the section is the first two; the member sets the length
    if ((dimensions = dims("PL|FB", 2) ?? dims("PL|FB", 3)))
      return { t: "box", d: dimensions[0], b: dimensions[1] };
    const pipe = new RegExp(`^PIPE(${dimension})(STD|XXS|XS)$`).exec(s);
    if (pipe) {
      const odByNps: Record<string, number> = {
        "0.5": 0.84,
        "0.75": 1.05,
        "1": 1.315,
        "1.25": 1.66,
        "1.5": 1.9,
        "2": 2.375,
        "2.5": 2.875,
        "3": 3.5,
        "3.5": 4,
        "4": 4.5,
        "5": 5.563,
        "6": 6.625,
        "8": 8.625,
        "10": 10.75,
        "12": 12.75,
      };
      const d = odByNps[String(value(pipe[1]))];
      if (d) {
        const wall =
          d * (pipe[2] === "XXS" ? 0.16 : pipe[2] === "XS" ? 0.08 : 0.06);
        return { t: "box", d, b: d, tf: wall, tw: wall };
      }
    }
    return { t: "box", d: 8, b: 6, unknown: true };
  },
  tone: (st: PieceState): Tone =>
    st === "auto" ? "auto" : st === "add" ? "add" : "ok",
};
