/**
 * Auto builder (plan §14): what a drawing page holds and how its plan views fit together, from the page's positioned text
 * and line work — for plans the grid-line placement cannot place (no grid bubbles), such as canopy and walkway plans drawn
 * in parts joined by match lines. Pure: no DOM, no pdf.js; the Auto builder screen opens the pages (pageGeometry) and
 * saves assemble()'s result as the job's `auto` settings, which MS.build uses for those reads only.
 *
 * Rules, each from how steel drawings are drawn:
 * - a view's title sits under the view, in larger text than notes: PLAN / ELEVATION / SECTION / DETAIL / ISOMETRIC / VIEW
 *   (not KEY PLAN, not inside the title block);
 * - a plan view's top of steel is the T.O.S. note just under its title, else the U.N.O. (or most common) note inside it;
 * - MATCH LINE A-A labels the line where one view continues in another: a long straight line next to the label (dashed
 *   preferred) that cuts across the view's framing — vertical for a view wider than deep — near one end of it (a
 *   label's underline or leader is not). Two plan views with the same tag are joined so the lines coincide; a tag used more than
 *   twice is paired within the same sheet family (501E1xx), then by a REFER SHEET hint, else left unjoined;
 * - finish grade is the elevation written with FINISH GRADE (else GRADE, not GRADE BEAM).
 * Joining translates only: the views must be drawn in the same orientation and their own scales (each read's ppf).
 */
import type { PageText, Seg } from "../drawings/pdf";
import {
  AUTO_VERSION,
  roleOfTitle,
  viewOf,
  type AutoPlan,
  type AutoRead,
  type AutoView,
  type SheetRole,
} from "@shared/autoModel";
import { MS } from "./space";
import type { Line4, Piece } from "./domain";

export type PageGeo = { w: number; h: number; text: PageText[]; segs: Seg[] };
export type MatchLine = {
  tag: string;
  view: number;
  axis: "V" | "H";
  at: number;
  mid: number;
  refer: string;
};
export type PageFacts = {
  key: string;
  sheet: string;
  title: string;
  ppf: number;
  role: SheetRole;
  views: AutoView[];
  lines: MatchLine[];
  grade: { v: number; text: string; finish: boolean }[];
  notes: string[];
};

const KIND = /\b(PLAN|ELEVATION|SECTION|DETAIL|ISOMETRIC|VIEW)S?\b/i;
const MATCH = /MATCH\s*-?\s*LINE/i;
const TAG_IN = /MATCH\s*-?\s*LINE\s*\(?\s*([A-Z0-9]{1,2})\s*-\s*\1\b/i;
const TAG_ALONE = /^\s*\(?\s*([A-Z0-9]{1,2})\s*-\s*\1\s*\)?\s*$/i;
const REFER =
  /REFER(?:\s+TO)?\s+(?:SHEET|DWG\.?|DRAWING)\s*#?\s*([A-Z0-9][A-Z0-9.\-]{1,14})/i;
const ELV =
  /\bEL(?:EV)?\.?\s*(\(\s*[+\-\u00b1]\s*\)|[+\-\u00b1])?\s*=?\s*(\d{1,4}\s*'\s*-?\s*(?:\d{1,2}(?:\s+\d{1,2}\s*\/\s*\d{1,2})?)?)/i;
const UNO = /\bU\.?\s*N\.?\s*O\b|\bTYP/i;

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};
const elevIn = (s: string): number | null => {
  const m = ELV.exec(s);
  if (!m) return null;
  const v = MS.ft(m[2]);
  return v == null ? null : m[1] && m[1].includes("-") ? -v : v;
};
const kindOf = (s: string): AutoView["kind"] => {
  const t = s.toUpperCase();
  if (/ISOMETRIC|3-?D\s+VIEW/.test(t)) return "isometric";
  if (/\bPLANS?\b/.test(t)) return "plan";
  if (/\bELEVATIONS?\b/.test(t)) return "elevation";
  if (/\bSECTIONS?\b/.test(t)) return "section";
  if (/\bDETAILS?\b/.test(t)) return "detail";
  return "other";
};
const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
const segLen = (q: XY4) => Math.hypot(q[2] - q[0], q[3] - q[1]);
/** distance from a point to a segment */
const toSeg = (x: number, y: number, q: Seg) => {
  const dx = q[2] - q[0],
    dy = q[3] - q[1],
    L = dx * dx + dy * dy,
    t = L
      ? Math.max(0, Math.min(1, ((x - q[0]) * dx + (y - q[1]) * dy) / L))
      : 0;
  return Math.hypot(x - (q[0] + t * dx), y - (q[1] + t * dy));
};

/** The page's view titles: large horizontal text with a view word, pieces on one line joined (CAD splits titles). */
export function viewTitles(
  geo: Pick<PageGeo, "w" | "h" | "text">
): { s: string; x: number; y: number; w: number; h: number }[] {
  const body = median(geo.text.map(t => t.h).filter(h => h > 0)),
    big = geo.text
      .filter(t => Math.abs(t.rot) < 5 && t.h >= Math.max(body * 1.2, 6))
      .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { s: string; x: number; y: number; w: number; h: number }[] = [];
  big.forEach(t => {
    const l = lines.find(
      o =>
        Math.abs(o.y - t.y) < 2 &&
        Math.abs(o.h - t.h) < 1.5 &&
        t.x >= o.x &&
        t.x - (o.x + o.w) < 3 * t.h
    );
    if (l) {
      l.s += " " + t.s.trim();
      l.w = Math.max(l.w, t.x + t.w - l.x);
    } else lines.push({ s: t.s.trim(), x: t.x, y: t.y, w: t.w, h: t.h });
  });
  return lines.filter(
    l =>
      KIND.test(l.s) &&
      l.s.length >= 4 &&
      !/KEY[\s_]*PLAN/i.test(l.s) &&
      !/^\s*(SEE|REFER|TYP|ALL|NOTE|TOP OF|BOTTOM OF|T\.\s*O\.)\b/i.test(l.s) &&
      !/[:;]|\b(ARE|IS|SHALL|BE|SET|REGARDING|NOTES?)\b/i.test(l.s) &&
      l.s.split(/\s+/).length <= 14 &&
      !(l.x > geo.w * 0.79 && l.y > geo.h * 0.6) &&
      l.x < geo.w * 0.93
  );
}

/**
 * One page's facts. ctx: the read (key, its sheet, title and scale). Views are kept in page order (top to bottom, left to
 * right); only plan views can be placed.
 */
export function analyzePage(
  geo: PageGeo,
  ctx: {
    key: string;
    sheet: string;
    title: string;
    ppf: number;
    pts?: readonly (readonly [number, number])[];
  }
): PageFacts {
  const notes: string[] = [],
    titles = viewTitles(geo),
    views: AutoView[] = titles.slice(0, 16).map(t => ({
      title: t.s.slice(0, 160),
      tx: t.x,
      ty: t.y,
      tw: t.w,
      kind: kindOf(t.s),
      tos: null,
      tosText: "",
      dx: null,
      dy: null,
      g: null,
      via: "",
    }));
  if (titles.length > 16)
    notes.push(titles.length + " view titles; the first 16 were used");
  // top of steel per plan view
  const tosNotes = geo.text
    .map(t => ({ t, v: MS.tosValue(t.s) }))
    .filter(
      (o): o is { t: PageText; v: number } =>
        o.v != null && Math.abs(o.v) < 2000
    );
  views.forEach((v, i) => {
    if (v.kind !== "plan") return;
    const th = titles[i].h,
      under = tosNotes
        .filter(
          ({ t }) =>
            t.y > v.ty &&
            t.y <= v.ty + 4 * th + 40 &&
            t.x >= v.tx - 150 &&
            t.x <= v.tx + v.tw + 150
        )
        .sort((a, b) => a.t.y - b.t.y)[0];
    if (under) {
      v.tos = under.v;
      v.tosText = under.t.s.slice(0, 120);
      return;
    }
    const inside = tosNotes.filter(({ t }) => viewOf(views, t.x, t.y) === i),
      pool = inside.some(o => UNO.test(o.t.s))
        ? inside.filter(o => UNO.test(o.t.s))
        : inside;
    if (!pool.length) return;
    const n = new Map<number, { c: number; s: string }>();
    pool.forEach(o => n.set(o.v, { c: (n.get(o.v)?.c ?? 0) + 1, s: o.t.s }));
    const [val, o] = [...n.entries()].sort(
      (a, b) => b[1].c - a[1].c || a[0] - b[0]
    )[0];
    v.tos = val;
    v.tosText = o.s.slice(0, 120);
  });
  // each plan view's framing extent, from the read's piece ends and column labels
  const box = views.map(() => ({
    x0: Infinity,
    y0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
    n: 0,
  }));
  (ctx.pts || []).forEach(([x, y]) => {
    const i = viewOf(views, x, y);
    if (i < 0 || views[i].kind !== "plan") return;
    const b = box[i];
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
    b.n++;
  });
  const framed = (i: number) =>
    i >= 0 &&
    box[i].n >= 4 &&
    box[i].x1 - box[i].x0 + (box[i].y1 - box[i].y0) > 0
      ? box[i]
      : null;
  const anyFramed = views.some((_, i) => views[i].kind === "plan" && framed(i));
  /**
   * How well line q cuts plan view i's framing: across it (vertical for a view wider than deep), over at least 30% of its
   * depth, at or near one of its ends. Returns the overlap fraction, or 0 when it does not.
   */
  const cuts = (i: number, q: Seg, vert: boolean) => {
    const b = framed(i);
    if (views[i].kind !== "plan" || !b) return 0;
    const wide = b.x1 - b.x0 >= b.y1 - b.y0;
    if (vert !== wide) return 0;
    const [c0, c1] = vert
        ? [Math.min(q[1], q[3]), Math.max(q[1], q[3])]
        : [Math.min(q[0], q[2]), Math.max(q[0], q[2])],
      [d0, d1] = vert ? [b.y0, b.y1] : [b.x0, b.x1],
      [l0, l1] = vert ? [b.x0, b.x1] : [b.y0, b.y1],
      pos = vert ? q[0] : q[1],
      reach = 0.25 * (l1 - l0) + 3 * ctx.ppf,
      over = (Math.min(c1, d1) - Math.max(c0, d0)) / Math.max(1e-6, d1 - d0);
    if (over < 0.3) return 0;
    if (
      pos < l0 - reach ||
      pos > l1 + reach ||
      (pos > l0 + reach && pos < l1 - reach)
    )
      return 0;
    return Math.min(1, over);
  };
  // match lines
  const long = geo.segs.filter(
      q => segLen(q) >= Math.max(100, Math.min(geo.w, geo.h) * 0.05)
    ),
    lines: MatchLine[] = [];
  geo.text
    .filter(t => MATCH.test(t.s))
    .forEach(t => {
      let tag = TAG_IN.exec(t.s)?.[1]?.toUpperCase() ?? "";
      if (!tag) {
        const o = geo.text
          .filter(u => u !== t && TAG_ALONE.test(u.s) && near(u, t) < 80)
          .sort((a, b) => near(a, t) - near(b, t))[0];
        tag = o ? TAG_ALONE.exec(o.s)![1].toUpperCase() : "";
      }
      if (!tag)
        return void notes.push(
          "a MATCH LINE label without a tag (A-A) was skipped"
        );
      const refer =
        (REFER.exec(t.s) ||
          geo.text
            .filter(u => REFER.test(u.s) && near(u, t) < 120)
            .map(u => REFER.exec(u.s))
            .find(Boolean))?.[1]?.toUpperCase() ?? "";
      // the label's two ends (vertical text runs up the page)
      const rad = (t.rot * Math.PI) / 180,
        ex = t.x + Math.cos(rad) * t.w,
        ey = t.y + Math.sin(rad) * t.w;
      let best: { q: Seg; view: number } | null = null,
        bs = Infinity;
      long.forEach(q => {
        const L = segLen(q),
          vert = Math.abs(q[2] - q[0]) < 0.03 * L,
          hor = Math.abs(q[3] - q[1]) < 0.03 * L;
        if (!vert && !hor) return;
        // the sheet border and drawing frame are not match lines
        if (L > 0.8 * (vert ? geo.h : geo.w)) return;
        const d = Math.min(
          toSeg(t.x, t.y, q),
          toSeg(ex, ey, q),
          toSeg((t.x + ex) / 2, (t.y + ey) / 2, q)
        );
        if (d > (anyFramed ? 150 : 90)) return;
        let view = -1;
        if (anyFramed) {
          // the view whose framing this line cuts; the line decides, not the label (a label can sit between two views)
          let bo = 0;
          views.forEach((_, i) => {
            const o = cuts(i, q, vert);
            if (o > bo) {
              bo = o;
              view = i;
            }
          });
          if (view < 0) return;
        } else view = viewOf(views, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2);
        // match lines are drawn dashed (phantom); a solid line is taken only when no dashed line qualifies
        const sc = d + (q[5] ? 0 : 1000) - Math.min(L, 400) / 40;
        if (sc < bs) {
          bs = sc;
          best = { q, view };
        }
      });
      if (!best)
        return void notes.push(
          "match line " +
            tag +
            "-" +
            tag +
            ": its line was not found next to the label"
        );
      const { q, view } = best as { q: Seg; view: number },
        V = Math.abs(q[2] - q[0]) < Math.abs(q[3] - q[1]),
        mx = (q[0] + q[2]) / 2,
        my = (q[1] + q[3]) / 2;
      if (view < 0 || views[view].kind !== "plan") return;
      if (lines.some(l => l.tag === tag && l.view === view)) return;
      // the line's middle over the framing it cuts (a line drawn past the framing does not shift the join)
      const fb = framed(view),
        [c0, c1] = V
          ? [Math.min(q[1], q[3]), Math.max(q[1], q[3])]
          : [Math.min(q[0], q[2]), Math.max(q[0], q[2])],
        [d0, d1] = fb ? (V ? [fb.y0, fb.y1] : [fb.x0, fb.x1]) : [c0, c1],
        lo = Math.max(c0, d0),
        hi = Math.min(c1, d1),
        mid = hi > lo ? (lo + hi) / 2 : V ? my : mx;
      lines.push({
        tag,
        view,
        axis: V ? "V" : "H",
        at: V ? mx : my,
        mid,
        refer,
      });
    });
  // finish grade
  const grade: PageFacts["grade"] = [];
  geo.text
    .filter(t => /\bGRADE\b/i.test(t.s) && !/GRADE\s*BEAM/i.test(t.s))
    .forEach(t => {
      const finish = /FINISH(?:ED)?\s*GRADE/i.test(t.s);
      let v = elevIn(t.s),
        text = t.s;
      if (v == null) {
        const o = geo.text
          .filter(u => u !== t && elevIn(u.s) != null && near(u, t) < 45)
          .sort((a, b) => near(a, t) - near(b, t))[0];
        if (o) {
          v = elevIn(o.s);
          text = o.s + " " + t.s;
        }
      }
      if (v != null && Math.abs(v) < 2000)
        grade.push({ v, text: text.slice(0, 120), finish });
    });
  let role = roleOfTitle(ctx.title);
  if (
    (role === "other" || role === "details") &&
    views.some(v => v.kind === "plan")
  )
    role = "plan";
  return {
    key: ctx.key,
    sheet: ctx.sheet,
    title: ctx.title,
    ppf: ctx.ppf,
    role,
    views,
    lines,
    grade,
    notes,
  };
}

/** A sheet's family for pairing repeated match-line tags: the sheet number without its last two digits (501E102 → 501E1). */
const family = (sheet: string) =>
  String(sheet || "")
    .toUpperCase()
    .replace(/\d{1,2}$/, "");

/**
 * Join the analysed pages' plan views by their match lines and give every plan view a place. Views joined directly or
 * through others form one group; a plan view joined to nothing is a group of its own. → the plan to save.
 */
export function assemble(
  pages: PageFacts[],
  at = new Date().toISOString()
): AutoPlan {
  const notes: string[] = [];
  type Node = { p: PageFacts; i: number; id: string };
  const nodes: Node[] = [];
  const order = pages
    .slice()
    .sort(
      (a, b) =>
        a.sheet.localeCompare(b.sheet, undefined, { numeric: true }) ||
        a.key.localeCompare(b.key)
    );
  order.forEach(p => {
    if (!(p.ppf > 0) || (p.role !== "plan" && p.role !== "other")) return;
    p.views.forEach((v, i) => {
      if (v.kind === "plan") nodes.push({ p, i, id: p.key + "#" + i });
    });
  });
  const nodeOf = new Map(nodes.map(n => [n.id, n]));
  // the match lines by tag
  const byTag = new Map<string, { n: Node; l: MatchLine }[]>();
  nodes.forEach(n =>
    n.p.lines
      .filter(l => l.view === n.i)
      .forEach(l => {
        const a = byTag.get(l.tag) ?? [];
        a.push({ n, l });
        byTag.set(l.tag, a);
      })
  );
  type Edge = { a: { n: Node; l: MatchLine }; b: { n: Node; l: MatchLine } };
  const edges: Edge[] = [];
  byTag.forEach((list, tag) => {
    const label = tag + "-" + tag;
    if (list.length < 2)
      return void notes.push(
        "match line " +
          label +
          " on " +
          list[0].n.p.sheet +
          ": its other half is not on the analysed sheets"
      );
    const pair = (xs: { n: Node; l: MatchLine }[]) => {
      if (xs.length !== 2) return false;
      if (xs[0].l.axis !== xs[1].l.axis) {
        notes.push(
          "match line " +
            label +
            ": drawn vertical on one sheet and horizontal on the other; not joined"
        );
        return true;
      }
      edges.push({ a: xs[0], b: xs[1] });
      return true;
    };
    if (pair(list)) return;
    const fams = new Map<string, { n: Node; l: MatchLine }[]>();
    list.forEach(o =>
      fams.set(family(o.n.p.sheet), [
        ...(fams.get(family(o.n.p.sheet)) ?? []),
        o,
      ])
    );
    const rest: { n: Node; l: MatchLine }[] = [];
    fams.forEach(xs => {
      if (!pair(xs)) rest.push(...xs);
    });
    const used = new Set<{ n: Node; l: MatchLine }>();
    rest.forEach(o => {
      if (used.has(o) || !o.l.refer) return;
      const other = rest.find(
        q => q !== o && !used.has(q) && q.n.p.sheet.toUpperCase() === o.l.refer
      );
      if (other && pair([o, other])) {
        used.add(o);
        used.add(other);
      }
    });
    const left = rest.filter(o => !used.has(o));
    if (left.length)
      notes.push(
        "match line " +
          label +
          " appears on " +
          left.map(o => o.n.p.sheet).join(", ") +
          " with no single partner; not joined"
      );
  });
  // place: breadth first from the first plan view of each group
  const place = new Map<
    string,
    { dx: number; dy: number; g: number; via: string }
  >();
  let groups = 0;
  nodes.forEach(seed => {
    if (place.has(seed.id)) return;
    const g = groups++;
    place.set(seed.id, { dx: 0, dy: 0, g, via: "" });
    const queue = [seed];
    while (queue.length) {
      const A = queue.shift()!,
        pa = place.get(A.id)!;
      edges.forEach(e => {
        const [mine, other] =
          e.a.n === A ? [e.a, e.b] : e.b.n === A ? [e.b, e.a] : [null, null];
        if (!mine || !other || place.has(other.n.id)) return;
        const fa = A.p.ppf,
          fb = other.n.p.ppf,
          V = mine.l.axis === "V",
          dx = V
            ? mine.l.at / fa + pa.dx - other.l.at / fb
            : mine.l.mid / fa + pa.dx - other.l.mid / fb,
          dy = V
            ? -mine.l.mid / fa + pa.dy + other.l.mid / fb
            : -mine.l.at / fa + pa.dy + other.l.at / fb;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        place.set(other.n.id, {
          dx: r3(dx),
          dy: r3(dy),
          g,
          via:
            "joined to " +
            A.p.sheet +
            (A.p.views.filter(v => v.kind === "plan").length > 1
              ? " (" + viewName(A) + ")"
              : "") +
            " at match line " +
            mine.l.tag +
            "-" +
            mine.l.tag,
        });
        queue.push(other.n);
      });
    }
  });
  function viewName(n: Node) {
    const plans = n.p.views
      .map((v, i) => ({ v, i }))
      .filter(o => o.v.kind === "plan");
    const k = plans.findIndex(o => o.i === n.i);
    return plans.length > 1
      ? k === 0
        ? "upper view"
        : k === plans.length - 1
          ? "lower view"
          : "view " + (k + 1)
      : "view";
  }
  // the group's first view: say how the rest relate
  const sizeOf = new Map<number, number>();
  place.forEach(p => sizeOf.set(p.g, (sizeOf.get(p.g) ?? 0) + 1));
  place.forEach((p, id) => {
    if (p.via) return;
    p.via =
      (sizeOf.get(p.g) ?? 1) > 1
        ? "first view of a group joined by match lines"
        : "placed on its own (no match line joins it to another plan)";
    void id;
  });
  // finish grade
  const gr = pages.flatMap(p => p.grade),
    pool = gr.some(o => o.finish) ? gr.filter(o => o.finish) : gr,
    cnt = new Map<number, { c: number; text: string }>();
  pool.forEach(o =>
    cnt.set(o.v, { c: (cnt.get(o.v)?.c ?? 0) + 1, text: o.text })
  );
  const top = [...cnt.entries()].sort(
    (a, b) => b[1].c - a[1].c || a[0] - b[0]
  )[0];
  if (cnt.size > 1)
    notes.push(
      "more than one grade elevation found (" +
        [...cnt.keys()].map(v => MS.elev(v)).join(", ") +
        "); the most common is used"
    );
  const reads: AutoRead[] = order.map(p => ({
    key: p.key,
    sheet: p.sheet.slice(0, 60),
    role: p.role,
    views: p.views.map((v, i) => {
      const at = place.get(p.key + "#" + i);
      return at && nodeOf.has(p.key + "#" + i)
        ? { ...v, dx: at.dx, dy: at.dy, g: at.g, via: at.via.slice(0, 160) }
        : { ...v, dx: null, dy: null, g: null, via: "" };
    }),
    notes: p.notes.slice(0, 12).map(n => n.slice(0, 200)),
  }));
  return {
    v: AUTO_VERSION,
    at: at.slice(0, 40),
    base: top ? top[0] : null,
    baseText: top ? top[1].text.slice(0, 120) : "",
    reads,
    groups,
    notes: notes.slice(0, 40).map(n => n.slice(0, 240)),
  };
}

// ---------- typical members ----------
/** a member drawn like a labeled one; mark/desc are copied from that source piece (marked as typical, for checking) */
export type TypicalAdd = {
  a: Line4;
  size: string;
  k: Piece["k"];
  len: number;
  like: string;
  mark: string;
  desc?: string;
};
/** a line by its first four numbers (a Seg carries weight, dash and colour after them) */
type XY4 = {
  readonly 0: number;
  readonly 1: number;
  readonly 2: number;
  readonly 3: number;
};
const angOf = (q: XY4) => {
  const t = Math.atan2(q[3] - q[1], q[2] - q[0]);
  return ((t % Math.PI) + Math.PI) % Math.PI;
};
const angDiff = (a: number, b: number) => {
  const d = Math.abs(a - b) % Math.PI;
  return Math.min(d, Math.PI - d);
};
/** perpendicular distance from (x, y) to the infinite line through q, and q's projected overlap with r (0..1 of the shorter) */
const perp = (q: XY4, x: number, y: number) => {
  const L = Math.hypot(q[2] - q[0], q[3] - q[1]) || 1;
  return Math.abs((q[2] - q[0]) * (q[1] - y) - (q[0] - x) * (q[3] - q[1])) / L;
};
const overlap = (q: XY4, r: XY4) => {
  const L = Math.hypot(q[2] - q[0], q[3] - q[1]) || 1,
    ux = (q[2] - q[0]) / L,
    uy = (q[3] - q[1]) / L,
    t = (x: number, y: number) => (x - q[0]) * ux + (y - q[1]) * uy,
    a0 = Math.min(t(r[0], r[1]), t(r[2], r[3])),
    a1 = Math.max(t(r[0], r[1]), t(r[2], r[3])),
    o = Math.min(L, a1) - Math.max(0, a0),
    Lr = Math.hypot(r[2] - r[0], r[3] - r[1]) || 1;
  return o / Math.min(L, Lr);
};
/** the same member: parallel, within `tol` of each other's line and overlapping most of the shorter */
const coincide = (q: XY4, r: XY4, tol: number) =>
  angDiff(angOf(q), angOf(r)) < 0.035 &&
  perp(q, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2) <= tol &&
  perp(r, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2) <= tol &&
  overlap(q, r) >= 0.6;

/**
 * Members drawn but not labeled because the drawing labels one and draws the rest the same (TSMC canopy frames and edge
 * members). Candidates are solid lines at the member line weight (the weight carrying the most length of solid lines at
 * least 1 ft long lying on this read's own pieces, so weld ticks, hatching and other short strokes on a member cannot
 * outvote it), a double line of similar length merged to its centreline, inside the framing of the read's pieces and
 * column labels (2 ft margin). A
 * candidate is added only when a labeled piece of this read has the same direction and length (within 3%, at least 6");
 * it takes that piece's size and kind. Lines that coincide with any existing piece (rejected ones too) are skipped.
 */
export function typicalMembers(
  geo: Pick<PageGeo, "segs">,
  r: {
    ppf: number;
    pcs: readonly Piece[];
    cols?: readonly { x: number; y: number }[];
  },
  max = 700
): TypicalAdd[] {
  const ppf = r.ppf;
  // templates: labeled pieces only (never one this builder added, so lengths cannot drift from pass to pass)
  const live = r.pcs.filter(
    p =>
      p.st !== "no" &&
      p.size &&
      !isTypical(p) &&
      Math.hypot(p.a[2] - p.a[0], p.a[3] - p.a[1]) > 0
  );
  if (!(ppf > 0) || !live.length || r.pcs.length >= max) return [];
  const tol = 0.75 * ppf;
  // the member line weight: the weight carrying the most length of solid lines (1 ft or longer) lying on this read's pieces
  const wts = new Map<number, number>();
  geo.segs.forEach(q => {
    if (q[5]) return;
    const L = segLen(q);
    if (L < ppf) return;
    if (live.some(p => coincide(p.a, q, tol))) {
      const w = Math.round(q[4] * 100) / 100;
      wts.set(w, (wts.get(w) ?? 0) + L);
    }
  });
  const wm = [...wts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (wm == null) return [];
  // framing extent
  const xs: number[] = [],
    ys: number[] = [];
  live.forEach(p => {
    xs.push(p.a[0], p.a[2]);
    ys.push(p.a[1], p.a[3]);
  });
  (r.cols || []).forEach(c => {
    xs.push(c.x);
    ys.push(c.y);
  });
  const m = 2 * ppf,
    X0 = Math.min(...xs) - m,
    X1 = Math.max(...xs) + m,
    Y0 = Math.min(...ys) - m,
    Y1 = Math.max(...ys) + m,
    inside = (x: number, y: number) => x >= X0 && x <= X1 && y >= Y0 && y <= Y1;
  const cand = geo.segs.filter(
    q =>
      !q[5] &&
      Math.abs(q[4] - wm) < 0.05 &&
      segLen(q) >= 3 * ppf &&
      inside(q[0], q[1]) &&
      inside(q[2], q[3])
  );
  // merge double lines into centrelines
  const used = new Set<number>(),
    lines: Line4[] = [];
  cand.forEach((q, i) => {
    if (used.has(i)) return;
    used.add(i);
    const mate = cand.findIndex(
      (u, j) =>
        !used.has(j) &&
        angDiff(angOf(q), angOf(u)) < 0.035 &&
        perp(q, (u[0] + u[2]) / 2, (u[1] + u[3]) / 2) <= tol &&
        overlap(q, u) >= 0.8 &&
        Math.min(segLen(q), segLen(u)) >= 0.8 * Math.max(segLen(q), segLen(u))
    );
    if (mate < 0) return void lines.push([q[0], q[1], q[2], q[3]]);
    used.add(mate);
    const u = cand[mate],
      flip = (q[2] - q[0]) * (u[2] - u[0]) + (q[3] - q[1]) * (u[3] - u[1]) < 0,
      [ux0, uy0, ux1, uy1] = flip
        ? [u[2], u[3], u[0], u[1]]
        : [u[0], u[1], u[2], u[3]];
    lines.push([
      (q[0] + ux0) / 2,
      (q[1] + uy0) / 2,
      (q[2] + ux1) / 2,
      (q[3] + uy1) / 2,
    ]);
  });
  /**
   * Deck, panel, louver or hatch line work: parallel lines repeated at under 2'-6". A line with parallel line work at two or
   * more distinct offsets that close lies inside such a run; a framing member has at most one (TSMC edge members have one
   * panel line about 1'-6" inside them). An offset counts when the lines at it cover at least 30% of the line's length
   * together, so a run broken into fragments is still found, while one short stray line beside a member is not.
   */
  const all: XY4[] = [...lines, ...r.pcs.map(p => p.a)],
    dense = (c: Line4) => {
      const L = Math.hypot(c[2] - c[0], c[3] - c[1]) || 1,
        nx = -(c[3] - c[1]) / L,
        ny = (c[2] - c[0]) / L,
        offs: { d: number; cov: number }[] = [];
      all.forEach(o => {
        if (o === c || angDiff(angOf(c), angOf(o)) >= 0.035) return;
        const d =
          ((o[0] + o[2]) / 2 - c[0]) * nx + ((o[1] + o[3]) / 2 - c[1]) * ny;
        if (Math.abs(d) <= tol || Math.abs(d) >= 2.5 * ppf) return;
        const cov = Math.max(0, overlap(c, o)) * Math.min(L, segLen(o)),
          e = offs.find(e => Math.abs(e.d - d) <= tol);
        if (cov <= 0) return;
        if (e) e.cov += cov;
        else offs.push({ d, cov });
      });
      return offs.filter(e => e.cov >= 0.3 * L).length >= 2;
    };
  const out: TypicalAdd[] = [],
    r2 = (v: number) => Math.round(v * 100) / 100;
  for (const c of lines) {
    if (dense(c)) continue;
    if (r.pcs.length + out.length >= max) break;
    if (
      r.pcs.some(p => coincide(p.a, c, tol)) ||
      out.some(o => coincide(o.a, c, tol))
    )
      continue;
    const L = Math.hypot(c[2] - c[0], c[3] - c[1]),
      a = angOf(c);
    let best: Piece | null = null,
      bd = Infinity;
    live.forEach(p => {
      const Lp = Math.hypot(p.a[2] - p.a[0], p.a[3] - p.a[1]),
        dl = Math.abs(L - Lp);
      if (
        angDiff(a, angOf(p.a)) >= 0.035 ||
        dl > Math.max(0.03 * Lp, 0.5 * ppf)
      )
        return;
      if (dl < bd) {
        bd = dl;
        best = p;
      }
    });
    if (!best) continue;
    const b = best as Piece;
    out.push({
      a: [r2(c[0]), r2(c[1]), r2(c[2]), r2(c[3])],
      size: b.size,
      k: b.k,
      len: r2(L / ppf),
      like: b.mark || b.size,
      mark: b.mark || "",
      ...(b.desc ? { desc: b.desc } : {}),
    });
  }
  return out;
}

const TYPICAL_NOTE = "Auto builder: drawn like ";
/** a piece the Auto builder added as typical of a labeled one */
export const isTypical = (p: Pick<Piece, "note">) =>
  (p.note || "").startsWith(TYPICAL_NOTE);
/** The read's pieces with the typical members added as Needs-review pieces (ids unused by the read). */
export function withTypical(
  pcs: readonly Piece[],
  adds: readonly TypicalAdd[],
  at: string
): Piece[] {
  const ids = new Set(pcs.map(p => p.id));
  let n = 1;
  const next = () => {
    while (ids.has("t" + n)) n++;
    ids.add("t" + n);
    return "t" + n;
  };
  return [
    ...pcs,
    ...adds.map(t => ({
      id: next(),
      k: t.k,
      mark: t.mark || "",
      ...(t.desc ? { desc: t.desc } : {}),
      size: t.size,
      a: t.a,
      len: t.len,
      ends: [[], []] as (string | null)[][],
      via: "" as const,
      st: "auto" as const,
      at,
      note: (
        TYPICAL_NOTE +
        t.like +
        (t.mark
          ? " (typical: mark copied, not labeled on the drawing)"
          : " (typical, not labeled)")
      ).slice(0, 200),
    })),
  ];
}

/**
 * Plan §15: should the Auto builder read a sheet's current read(s) again with the newer reader? Only when every piece on
 * them is still as the reader left it (nothing reviewed, fixed, added or rejected by hand) and none of their pieces has a
 * verification or erection record — members by workspace key "framing:<read key>/...", columns ("framing:c:...") by
 * the read the current model's column comes from (cols: the model's columns). Re-reading keeps hand levels and T.O.S.
 */
export function rereadDecision(
  rs: { key: string; v: number; pcs: { st: string }[] }[],
  tracked: string[],
  version: number,
  cols: readonly { key: string; rid: string }[] = []
): { again: boolean; keep: string } {
  if (!rs.length || rs.every(r => r.v >= version))
    return { again: false, keep: "" };
  if (rs.some(r => r.pcs.some(p => p.st !== "auto")))
    return { again: false, keep: "pieces on it were reviewed by hand" };
  const colRead = new Map(cols.map(c => ["framing:" + c.key, c.rid] as const));
  if (
    rs.some(r =>
      tracked.some(
        k => k.startsWith("framing:" + r.key + "/") || colRead.get(k) === r.key
      )
    )
  )
    return {
      again: false,
      keep: "its pieces have verification or erection records",
    };
  return { again: true, keep: "" };
}
