import { workspaceSchema, type Workspace } from "@shared/workspace";
import { stairFlightsSchema, type StairFlight } from "@shared/stairs";
import { stairSetDraftSchema, type StairSetDraft } from "@shared/stairSet";
import {
  stairProfileSetSchema,
  type StairProfileSet,
} from "@shared/stairProfiles";
import { autoPlanSchema, type AutoPlan } from "@shared/autoModel";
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
import type { ReadOut } from "./reader";

export type Kind = "beam" | "joist";

export type PieceState = "auto" | "ok" | "edit" | "add" | "no";

export type Line4 = [number, number, number, number];

export type Piece = {
  id: string;
  k: Kind;
  mark: string;
  size: string;
  a: Line4;
  len: number;
  ends: (string | null)[][];
  via: "" | "leader" | "hand";
  st: PieceState;
  by?: number;
  at?: string;
  note?: string;
  /** the drawing's description of the piece (FRAME, ANGLE ASM, PURLIN …) */
  desc?: string;
};

export type ReadData = {
  w: number;
  h: number;
  ppf: number;
  sl: string;
  lvl: string;
  lvlBy: "" | "read" | "hand";
  tos: number | null;
  tosBy: "" | "read" | "hand";
  grids: { n: string; a: Line4 }[];
  pcs: Piece[];
  cols: { mark: string; size: string; x: number; y: number; desc?: string }[];
  left: {
    label: string;
    k: Kind;
    mark: string;
    x: number;
    y: number;
    note: string;
    desc?: string;
  }[];
  aside: { label: string; mark: string; view: string; desc?: string }[];
};

export type Settings = {
  workspace?: Workspace;
  stairSet?: StairSetDraft;
  stairProfiles?: StairProfileSet;
  auto?: AutoPlan;
  stairs?: StairFlight[];
  allow: number;
  base: number | null;
  jw: { mark: string; lb: number }[];
};

export type RevLite = {
  identity?: string;
  n: number;
  state: string;
  pdf: string | null;
  img: string | null;
};

/** A register sheet as the model needs it. seq: the erection sequence (task id as text, '' when none). */
export type SheetLite = {
  id: number;
  sheet: string;
  title: string;
  seq: string;
  revs: RevLite[];
};

/** A stored read with where it belongs. key: MD.idOf(sid, rev, pg); id: the server's id (null before it is saved). */
export type ReadRec = ReadData & {
  key: string;
  id: number | null;
  sid: number;
  rev: number;
  pg: number;
  v: number;
  version: number;
  by: number | null;
  at: string;
};

export const STATES: Record<PieceState, string> = {
  auto: "Needs review",
  ok: "Accepted",
  edit: "Fixed",
  add: "Added by hand",
  no: "Rejected",
};

export const MAX = {
  pcs: 700,
  grids: 120,
  cols: 300,
  left: 400,
  aside: 100,
  jw: 1000,
};

export const FIELD_MAX = { mark: 24, size: 30, note: 200, desc: 32 };

/** pages read per drawing (a register sheet is normally one page) */
export const PAGES = 4;

export const r2 = (v: number) => Math.round(v * 100) / 100;

export const clampN = (v: unknown, lo: number, hi: number) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, r2(n))) : 0;
};

export const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);

export const pick = <T extends string>(
  v: unknown,
  opts: readonly T[],
  dflt: T
): T => (opts.includes(v as T) ? (v as T) : dflt);

export const line = (a: unknown): Line4 | null =>
  Array.isArray(a) && a.length === 4
    ? (a.map(v => clampN(v, -1e5, 1e5)) as Line4)
    : null;

/** an elevation in feet, or null when not known (blank is not zero) */
export const elevOrNull = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n)
    ? Math.min(20000, Math.max(-2000, Math.round(n * 10000) / 10000))
    : null;
};

/** Part of MD; spread into it in domain.ts. */
export const MD_CORE = {
  idOf: (sid: number | string, rev: number, pg: number) =>
    ("mr-" + sid + "-" + rev + "-" + pg)
      .replace(/[^A-Za-z0-9_.:-]/g, "_")
      .slice(0, 80),
  live: (p: { st: PieceState }) => p.st !== "no",
  accepted: (p: { st: PieceState }) =>
    p.st === "ok" || p.st === "edit" || p.st === "add",
  /** feet and inches to the nearest sixteenth: 23'-5 7/8" */
  feet: (f: number | null | undefined) => {
    if (!(f != null && f > 0)) return "—";
    const t = Math.round(f * 192) / 16,
      F = Math.floor(t / 12),
      I = t - F * 12,
      w = Math.floor(I),
      fr = Math.round((I - w) * 16);
    const g = (a: number, b: number): number => (b ? g(b, a % b) : a),
      n = fr / g(fr, 16),
      dd = 16 / g(fr, 16);
    return F + "'-" + w + (fr ? " " + n + "/" + dd : "") + '"';
  },
  lb: (n: number | null | undefined) =>
    n == null ? "—" : Math.round(n).toLocaleString("en-US") + " lb",
  /** the revision whose drawing a sheet shows: the issued one with a drawing, else the newest with one */
  curRev: (x: Pick<SheetLite, "revs">): RevLite | null => {
    const rs = (x.revs || []).filter(r => r.pdf || r.img);
    return (
      rs.find(r => r.state === "issued") ||
      [...rs].sort((a, b) => b.n - a.n)[0] ||
      null
    );
  },
  pieceName: (p: { mark?: string; size?: string }) =>
    [p.mark, p.size].filter(Boolean).join(" ") || "Piece",

  // ---------- weight ----------
  /**
   * lb per foot of a shape. W, S, M, HP, C, MC, WT, MT and ST shapes: the nominal weight in their name (W24X76 → 76).
   * HSS and angles: from their dimensions (steel at 490 lb/ft³ is 3.40 lb/ft per square inch of section), marked
   * approximate. Anything else: unknown (null).
   */
  lbPerFt: (
    size: string | null | undefined
  ): { lb: number; approx: boolean } | null => {
    const s = String(size || "")
      .toUpperCase()
      .replace(/\s+/g, "");
    let m = /^(W|S|M|HP|C|MC|WT|MT|ST)\d+(?:\.\d+)?X(\d+(?:\.\d+)?)$/.exec(s);
    if (m) return { lb: +m[2], approx: false };
    const num = (t: string) => {
      const q = /^(\d+)?(?:-?(\d+)\/(\d+))?$|^(\d*\.\d+)$/.exec(t || "");
      if (!q) return NaN;
      if (q[4]) return +q[4];
      return (q[1] ? +q[1] : 0) + (q[2] ? +q[2] / +q[3] : 0);
    };
    m = /^HSS(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X([\d./-]+)$/.exec(s);
    if (m) {
      const a = +m[1],
        b = +m[2],
        t = num(m[3]);
      if (!(t > 0) || t * 2 >= Math.min(a, b)) return null;
      return {
        lb: Math.round(3.4 * 2 * t * (a + b - 2 * t) * 100) / 100,
        approx: true,
      };
    }
    m = /^L(\d+(?:\.\d+)?)X(\d+(?:\.\d+)?)X([\d./-]+)$/.exec(s);
    if (m) {
      const a = +m[1],
        b = +m[2],
        t = num(m[3]);
      if (!(t > 0) || t >= Math.min(a, b)) return null;
      return {
        lb: Math.round(3.4 * t * (a + b - t) * 100) / 100,
        approx: true,
      };
    }
    return null;
  },
  /**
   * A piece's weight: a joist's from the project's joist list (lb per joist, by mark); a beam's from its shape and
   * length. The project's allowance (connections, %) is added to both. null when unknown.
   */
  weight: (
    p: { k: Kind; mark?: string; size?: string; len: number },
    cfg: Partial<Settings> | null | undefined
  ): { lb: number; approx: boolean; src: "list" | "shape" } | null => {
    const k = 1 + ((cfg && cfg.allow) || 0) / 100;
    if (p.k === "joist") {
      const j =
        cfg &&
        (cfg.jw || []).find(
          x => x.mark === String(p.mark || p.size || "").toUpperCase()
        );
      return j && j.lb > 0
        ? { lb: Math.round(j.lb * k), approx: false, src: "list" }
        : null;
    }
    const w = MD_CORE.lbPerFt(p.size);
    return w && p.len > 0
      ? { lb: Math.round(w.lb * p.len * k), approx: w.approx, src: "shape" }
      : null;
  },
  noSettings: (): Settings => ({ allow: 0, base: null, jw: [] }),

  // ---------- from the reader to a record ----------
  /** The reader's result as a read's data. Every piece starts as needing review; the level comes from MS.levelFields. */
  fromRead: (out: ReadOut, geo: { w: number; h: number }): ReadData => ({
    w: r2(geo.w),
    h: r2(geo.h),
    ppf: out.scale && out.scale.ptPerFt ? r2(out.scale.ptPerFt) : 0,
    sl:
      out.scale && out.scale.ptPerFt
        ? out.scale.agreed >= 3
          ? "from " + out.scale.agreed + " dimensions"
          : "from " + out.scale.from
        : "",
    lvl: "",
    lvlBy: "",
    tos: null,
    tosBy: "",
    grids: (out.grids || [])
      .slice(0, MAX.grids)
      .map(g => ({ n: g.name, a: [g.x0, g.y0, g.x1, g.y1] as Line4 })),
    pcs: (out.members || []).slice(0, MAX.pcs).map(m => ({
      id: "p" + m.n,
      k: m.kind,
      mark: m.mark || "",
      size: m.label,
      a: m.at,
      len: m.lenFt || 0,
      ends: m.ends || [[], []],
      via: m.via || "",
      st: "auto" as const,
      ...(m.desc ? { desc: m.desc.slice(0, FIELD_MAX.desc) } : {}),
    })),
    cols: (out.columns || []).slice(0, MAX.cols).map(c => ({
      mark: c.mark,
      size: c.label,
      x: c.x,
      y: c.y,
      ...(c.desc ? { desc: c.desc.slice(0, FIELD_MAX.desc) } : {}),
    })),
    left: (out.unplaced || []).slice(0, MAX.left).map(u => ({
      label: u.label,
      k: u.kind,
      mark: u.mark || "",
      x: u.x || 0,
      y: u.y || 0,
      note: u.note || "",
      ...(u.desc ? { desc: u.desc.slice(0, FIELD_MAX.desc) } : {}),
    })),
    aside: (out.otherViews || []).slice(0, MAX.aside).map(v => ({
      label: v.label,
      mark: v.mark || "",
      view: v.view,
      ...(v.desc ? { desc: v.desc.slice(0, FIELD_MAX.desc) } : {}),
    })),
  }),
  /**
   * A read's data cut to what the server keeps (SteelBuild MD_SAN.mdlRead; the server's zod schema refuses rather than
   * cuts): strings capped, numbers rounded and held in range, unknown states and kinds back to their default, lists
   * capped, pieces without a line or id dropped, duplicate piece ids dropped.
   */
  clean: (d: Partial<Record<keyof ReadData, unknown>>): ReadData => {
    const arr = <X>(
      v: unknown,
      f: (x: unknown) => X | null,
      max: number
    ): X[] =>
      (Array.isArray(v) ? v : [])
        .map(f)
        .filter((x): x is X => x != null)
        .slice(0, max);
    const obj = (v: unknown) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    const ids = new Set<string>();
    return {
      w: clampN(d.w, 0, 1e5),
      h: clampN(d.h, 0, 1e5),
      ppf: clampN(d.ppf, 0, 1e4),
      sl: str(d.sl, 40),
      lvl: str(d.lvl, 30),
      lvlBy: pick(d.lvlBy, ["", "read", "hand"] as const, ""),
      tos: elevOrNull(d.tos),
      tosBy: pick(d.tosBy, ["", "read", "hand"] as const, ""),
      grids: arr(
        d.grids,
        g => {
          const o = obj(g),
            a = o && line(o.a),
            n = o && str(o.n, 12);
          return a && n ? { n, a } : null;
        },
        MAX.grids
      ),
      pcs: arr(
        d.pcs,
        p => {
          const o = obj(p);
          if (!o) return null;
          const a = line(o.a),
            id = str(o.id, 40).replace(/[^A-Za-z0-9_.:-]/g, "");
          if (!a || !id || ids.has(id)) return null;
          ids.add(id);
          const by =
            typeof o.by === "number" && Number.isInteger(o.by)
              ? o.by
              : undefined;
          return {
            id,
            k: pick(o.k, ["beam", "joist"] as const, "beam"),
            mark: str(o.mark, FIELD_MAX.mark),
            size: str(o.size, FIELD_MAX.size),
            a,
            len: clampN(o.len, 0, 1000),
            ends: arr(
              o.ends,
              e => arr(e, s => (s == null || s === "" ? null : str(s, 40)), 6),
              2
            ),
            via: pick(o.via, ["", "leader", "hand"] as const, ""),
            st: pick(o.st, Object.keys(STATES) as PieceState[], "auto"),
            ...(by != null ? { by } : {}),
            ...(o.at ? { at: str(o.at, 30) } : {}),
            ...(o.note ? { note: str(o.note, FIELD_MAX.note) } : {}),
            ...(o.desc ? { desc: str(o.desc, FIELD_MAX.desc) } : {}),
          };
        },
        MAX.pcs
      ),
      cols: arr(
        d.cols,
        c => {
          const o = obj(c);
          return o
            ? {
                mark: str(o.mark, 24),
                size: str(o.size, 30),
                x: clampN(o.x, -1e5, 1e5),
                y: clampN(o.y, -1e5, 1e5),
                ...(o.desc ? { desc: str(o.desc, FIELD_MAX.desc) } : {}),
              }
            : null;
        },
        MAX.cols
      ),
      left: arr(
        d.left,
        u => {
          const o = obj(u);
          return o
            ? {
                label: str(o.label, 30),
                k: pick(o.k, ["beam", "joist"] as const, "beam"),
                mark: str(o.mark, 24),
                x: clampN(o.x, -1e5, 1e5),
                y: clampN(o.y, -1e5, 1e5),
                note: str(o.note, 60),
                ...(o.desc ? { desc: str(o.desc, FIELD_MAX.desc) } : {}),
              }
            : null;
        },
        MAX.left
      ),
      aside: arr(
        d.aside,
        u => {
          const o = obj(u);
          return o
            ? {
                label: str(o.label, 30),
                mark: str(o.mark, 24),
                view: str(o.view, 60),
                ...(o.desc ? { desc: str(o.desc, FIELD_MAX.desc) } : {}),
              }
            : null;
        },
        MAX.aside
      ),
    };
  },
  /** Settings cut to what the server keeps (SteelBuild MD_SAN.mdlJob). */
  cleanSettings: (d: {
    workspace?: unknown;
    stairSet?: unknown;
    stairProfiles?: unknown;
    auto?: unknown;
    stairs?: unknown;
    allow?: unknown;
    base?: unknown;
    jw?: unknown;
  }): Settings => {
    const seen = new Set<string>();
    return {
      ...(d.stairs !== undefined
        ? { stairs: stairFlightsSchema.parse(d.stairs) }
        : {}),
      ...(d.workspace !== undefined
        ? { workspace: workspaceSchema.parse(d.workspace) }
        : {}),
      ...(d.stairSet !== undefined
        ? { stairSet: stairSetDraftSchema.parse(d.stairSet) }
        : {}),
      ...(d.stairProfiles !== undefined
        ? { stairProfiles: stairProfileSetSchema.parse(d.stairProfiles) }
        : {}),
      ...(d.auto !== undefined && d.auto !== null
        ? { auto: autoPlanSchema.parse(d.auto) }
        : {}),
      allow: clampN(d.allow, 0, 50),
      base: elevOrNull(d.base),
      jw: (Array.isArray(d.jw) ? d.jw : [])
        .map(x => {
          const o =
              x && typeof x === "object"
                ? (x as Record<string, unknown>)
                : null,
            mark = o ? str(o.mark, 24).trim().toUpperCase() : "";
          return mark && !seen.has(mark) && seen.add(mark)
            ? { mark, lb: clampN(o!.lb, 0, 1e6) }
            : null;
        })
        .filter((x): x is { mark: string; lb: number } => !!x)
        .slice(0, MAX.jw),
    };
  },
  /** a piece's length in feet from its line on the page (page units per foot; 0 when the page has no scale), to the hundredth */
  lenOf: (a: readonly number[], ppf: number) =>
    ppf > 0
      ? Math.round((Math.hypot(a[2] - a[0], a[3] - a[1]) / ppf) * 100) / 100
      : 0,
  /** A page scale's name: a standard architectural scale (1/8" = 1'-0") when it is one, else inches to feet (1" = 7'). */
  scaleName: (ppf: number) => {
    if (!(ppf > 0)) return "";
    const ipf = ppf / 72,
      std = (
        [
          [1 / 16, "1/16"],
          [3 / 32, "3/32"],
          [1 / 8, "1/8"],
          [3 / 16, "3/16"],
          [1 / 4, "1/4"],
          [3 / 8, "3/8"],
          [1 / 2, "1/2"],
          [3 / 4, "3/4"],
          [1, "1"],
          [1.5, "1 1/2"],
          [3, "3"],
        ] as [number, string][]
      ).find(q => Math.abs(ipf / q[0] - 1) < 0.01);
    return std
      ? std[1] + '" = 1\'-0"'
      : '1" = ' + Math.round((72 / ppf) * 100) / 100 + "'";
  },

  // ---------- the sheet's own lines (snapping) and the pieces over it ----------
  /** The lines worth snapping to, as a flat array x0 y0 x1 y1 …: those at least 10 page units long. */
  lineIndex: (
    segs:
      | readonly { 0: number; 1: number; 2: number; 3: number }[]
      | null
      | undefined
  ) => {
    const out: number[] = [];
    (segs || []).forEach(q => {
      if (Math.hypot(q[2] - q[0], q[3] - q[1]) >= 10)
        out.push(q[0], q[1], q[2], q[3]);
    });
    return Float64Array.from(out);
  },
  /**
   * Point p moved onto the sheet's lines: the nearest line end within tol ('end'), else the nearest point on a line
   * within tol ('on'), where a line running toward from (the piece's other end) wins over one crossing it; else p ('').
   */
  snap: (
    L: Float64Array,
    p: readonly number[],
    tol: number,
    from?: readonly number[] | null
  ): [number, number, "" | "end" | "on"] => {
    let best: [number, number, "" | "end" | "on"] | null = null,
      bd = tol;
    for (let i = 0; i < L.length; i += 4)
      for (let j = 0; j < 4; j += 2) {
        const d = Math.hypot(L[i + j] - p[0], L[i + j + 1] - p[1]);
        if (d < bd) {
          bd = d;
          best = [L[i + j], L[i + j + 1], "end"];
        }
      }
    if (best) return best;
    bd = tol;
    const fl = from ? Math.hypot(p[0] - from[0], p[1] - from[1]) : 0;
    for (let i = 0; i < L.length; i += 4) {
      const x0 = L[i],
        y0 = L[i + 1],
        dx = L[i + 2] - x0,
        dy = L[i + 3] - y0,
        ll = dx * dx + dy * dy;
      if (!ll) continue;
      const t = Math.max(
          0,
          Math.min(1, ((p[0] - x0) * dx + (p[1] - y0) * dy) / ll)
        ),
        qx = x0 + t * dx,
        qy = y0 + t * dy;
      let d = Math.hypot(qx - p[0], qy - p[1]);
      if (
        from &&
        fl > tol &&
        Math.abs(dx * (p[1] - from[1]) - dy * (p[0] - from[0])) /
          (Math.sqrt(ll) * fl) <
          0.05
      )
        d *= 0.5;
      if (d < bd) {
        bd = d;
        best = [qx, qy, "on"];
      }
    }
    return best || [p[0], p[1], ""];
  },
  /** The piece whose line passes within tol of p (the nearest), or null. */
  pieceAt: <P extends { a: readonly number[] }>(
    pcs: P[] | null | undefined,
    p: readonly number[],
    tol: number
  ): P | null => {
    let best: P | null = null,
      bd = tol;
    (pcs || []).forEach(q => {
      const a = q.a,
        dx = a[2] - a[0],
        dy = a[3] - a[1],
        ll = dx * dx + dy * dy,
        t = ll
          ? Math.max(
              0,
              Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ll)
            )
          : 0;
      const d = Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
      if (d < bd) {
        bd = d;
        best = q;
      }
    });
    return best;
  },

  // ---------- a project's pieces ----------
};
