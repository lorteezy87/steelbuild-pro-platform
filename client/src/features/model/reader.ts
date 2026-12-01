/**
 * Reads the framing on one drawing page: grids, joists and beams with their piece marks, sizes, lengths and what each
 * end lands on, from the page's line work and text (pageGeometry in features/drawings/pdf.ts). Rules only, no AI: every
 * piece traces back to the label and the line it came from, and every piece is a suggestion until a person accepts it.
 * Measured blind on real sheets (SteelBuild docs/model/01-plan.md): joist placement plans ~100%, fabricators' erection
 * plans ~88% of labelled beams right; engineers' design sheets, stair plans and scans are not read.
 * Each label is read in its own frame at any angle (u along the text, v across it, + = below the baseline).
 *
 * Ported line for line from SteelBuild src/modules/model/reader.js, reader version 4 (measured 2026-11-03). Change the
 * rules only with the score script re-run, and bump READER_VERSION with any rule change. Pure: no DOM, no app.
 *
 * Version 5 (2026-11-08, checked on 20 real detailer erection sheets): sizes written with stacked fractions are joined back
 * into one size before anything else (HSS8X6X 1/4, HSS3-1/2X3-1/2X1/4); angles (L, 2L), pipe, plate/flat bar, tees and
 * fractional HSS are sizes; the row under a size is the piece's description (FRAME, COLUMN, ANGLE ASM); a beam's piece
 * mark may be any mark form directly above its size (B12, 501AA101); a COLUMN/POST description is a column; a leader may
 * start at the mark row; a span callout "(N PLC'S)" along a dimension line names the N members the dimension crosses.
 */
import {
  type Geo,
  type ReadOut,
  type T,
  type G,
  type Line,
  type Dashed,
  type Grid,
  type Member,
} from "./readerTypes";
import { readOtherViews } from "./readerViews";
import { readMembers } from "./readerMembers";
export type {
  Geo,
  Kind,
  ReadGrid,
  ReadMember,
  ReadColumn,
  ReadUnplaced,
  ReadOther,
  ReadOut,
} from "./readerTypes";

export const READER_VERSION = 5;

export function read(geo: Geo, page?: number): ReadOut {
  const PW = geo.w,
    PH = geo.h,
    raw = geo.text || [],
    segsRaw = geo.segs || [],
    n = page || 1;
  const MARKUP_LW = 4; // wider strokes are highlighter markups, not drawing linework

  // ---------- inputs: on the sheet only, exact duplicates dropped (CAD often draws things twice) ----------
  const uniq = <X>(a: X[], key: (x: X) => string) => {
    const s = new Set<string>();
    return a.filter(x => {
      const k = key(x);
      if (s.has(k)) return false;
      s.add(k);
      return true;
    });
  };
  const onPage = (x: number, y: number) =>
    x >= 0 && x <= PW && y >= 0 && y <= PH;
  const text0: T[] = uniq(
    raw
      .map(t => ({ ...t, s: t.s.trim() }))
      .filter(t => t.s && onPage(t.x, t.y)),
    t => t.s + "|" + t.x + "|" + t.y
  );
  const segs: G[] = uniq(segsRaw, g => g.join(","))
    .map(g => ({
      x0: g[0],
      y0: g[1],
      x1: g[2],
      y1: g[3],
      lw: g[4],
      dash: g[5] === 1,
      pat: g[6] || "",
    }))
    .filter(g => onPage(g.x0, g.y0) && onPage(g.x1, g.y1))
    .map(g => ({
      ...g,
      len: Math.hypot(g.x1 - g.x0, g.y1 - g.y0),
      ang: Math.atan2(g.y1 - g.y0, g.x1 - g.x0),
    }))
    .filter(g => g.len > 0.5);
  const rad = (d: number) => (d * Math.PI) / 180;
  const parallel = (a: number, b: number, tol = 0.035) =>
    Math.abs(Math.sin(a - b)) < tol;
  // a text item's frame: page point -> [u, v]; and back
  const frameOf = (t: T) => {
    const a = rad(t.rot),
      c = Math.cos(a),
      s = Math.sin(a);
    return {
      to: (x: number, y: number): [number, number] => {
        const dx = x - t.x,
          dy = y - t.y;
        return [dx * c + dy * s, -dx * s + dy * c];
      },
      from: (u: number, v: number): [number, number] => [
        t.x + u * c - v * s,
        t.y + u * s + v * c,
      ],
    };
  };
  // ---------- sizes written with stacked fractions: CAD writes "HSS8X6X" ¹ ₄ "(LSV)" or "HSS3-" ¹ ₂ "X3-" ¹ ₂ "X" ¹ ₄ as
  // separate items (the fraction digits smaller, the numerator raised). They are joined back into the one size they spell,
  // in place (text order, and so piece numbering, is kept), so the size reads whole and the digits don't pose as rows of
  // the label block. Only items that start a steel size and end where a fraction goes (X or -) are joined. ----------
  const SIZE_HEAD =
    /^(?:(?:\d?L|HSS|W|S|M|HP|C|MC|WT|MT|ST|PIPE|PL|FB)\s?\d[\dX.\-/ ]*[X-]|PL|FB)$/i;
  const text: T[] = (() => {
    const used = new Set<T>(),
      joined = new Map<T, T>();
    const small = (o: T, h: number) =>
      /^\d{1,2}$/.test(o.s) && o.h < 0.95 * h && o.h > 0.4 * h;
    for (const t of text0) {
      if (used.has(t) || !SIZE_HEAD.test(t.s)) continue;
      const F = frameOf(t),
        h = t.h,
        at = (o: T) => F.to(o.x, o.y),
        free = (o: T) => o !== t && !used.has(o) && Math.abs(o.rot - t.rot) < 1;
      const mine = new Set<T>();
      let s = t.s,
        end = t.w,
        any = false;
      for (let step = 0; step < 8; step++) {
        let got = false;
        if (/[X-]$/i.test(s) || /^(?:PL|FB)$/i.test(s)) {
          const one = text0.find(
            o =>
              free(o) &&
              !mine.has(o) &&
              /^\d{1,2}\/\d{1,2}$/.test(o.s) &&
              (([u, v]) =>
                u > end - 1 && u < end + 0.6 * h && Math.abs(v) < 0.5 * h)(
                at(o)
              )
          );
          if (one) {
            s += one.s;
            end = at(one)[0] + one.w;
            mine.add(one);
            got = true;
          } else {
            const num = text0.find(
              o =>
                free(o) &&
                !mine.has(o) &&
                small(o, h) &&
                (([u, v]) =>
                  u > end - 1 &&
                  u < end + 0.6 * h &&
                  v > -0.75 * h &&
                  v < 0.1 * h)(at(o))
            );
            const [nu, nv] = num ? at(num) : [0, 0];
            const den =
              num &&
              text0.find(
                o =>
                  free(o) &&
                  o !== num &&
                  !mine.has(o) &&
                  small(o, h) &&
                  (([u, v]) =>
                    u > nu - 0.3 * h &&
                    u < nu + num.w + 0.5 * h &&
                    v > nv + 0.2 * h &&
                    v < 0.6 * h)(at(o))
              );
            if (num && den) {
              s += num.s + "/" + den.s;
              end = Math.max(nu + num.w, at(den)[0] + den.w);
              mine.add(num);
              mine.add(den);
              got = true;
            }
          }
        }
        if (got) {
          any = true;
          continue;
        }
        if (!any) break;
        // the text after a fraction on the same baseline: more of the size (X3-, X) or a bracketed note ((LSV))
        const next = text0.find(
          o =>
            free(o) &&
            !mine.has(o) &&
            Math.abs(o.h - h) < 0.2 * h &&
            /^(?:X|-|\(|\[)/i.test(o.s) &&
            (([u, v]) =>
              u > end - 1 && u < end + 0.6 * h && Math.abs(v) < 0.3 * h)(at(o))
        );
        if (!next) break;
        mine.add(next);
        end = at(next)[0] + next.w;
        if (/^[([]/.test(next.s)) {
          s += " " + next.s;
          break;
        }
        s += next.s;
        if (!/[X-]$/i.test(s)) break;
      }
      if (!any) continue;
      mine.forEach(o => used.add(o));
      joined.set(t, { ...t, s, w: end });
    }
    return text0.filter(o => !used.has(o)).map(o => joined.get(o) || o);
  })();
  const med = (a: number[]) => {
    const s = [...a].sort((p, q) => p - q);
    return s.length ? s[Math.floor(s.length / 2)] : null;
  };

  // ---------- scale: feet-inch dimension strings against the dimension line under them, at any angle ----------
  const DIM = /^(\d+)'\s*-\s*(\d+)(?:\s*(\d+)\/(\d+))?"?$/;
  const ratios: { s: string; ft: number; pt: number; r: number }[] = [];
  for (const t of text) {
    const m = DIM.exec(t.s);
    if (!m) continue;
    const F = frameOf(t);
    let ft = +m[1] + (+m[2] + (m[3] ? +m[3] / +m[4] : 0)) / 12;
    if (!m[3]) {
      const f = text.find(
        o =>
          o !== t &&
          Math.abs(o.rot - t.rot) < 1 &&
          /^\d+\/\d+$/.test(o.s) &&
          (([u, v]) => u > t.w - 1 && u < t.w + 8 && Math.abs(v) < t.h * 0.9)(
            F.to(o.x, o.y)
          )
      );
      if (f) {
        const [a, b] = f.s.split("/").map(Number);
        ft += a / b / 12;
      }
    }
    if (ft < 3) continue;
    const uc = t.w / 2;
    const line = segs
      .filter(
        g =>
          !g.dash &&
          g.lw < MARKUP_LW &&
          parallel(g.ang, rad(t.rot)) &&
          g.len > Math.max(3 * t.w, 40)
      )
      .map(g => {
        const p = F.to(g.x0, g.y0),
          q = F.to(g.x1, g.y1);
        return {
          g,
          v: (p[1] + q[1]) / 2,
          a: Math.min(p[0], q[0]),
          b: Math.max(p[0], q[0]),
        };
      })
      .filter(L => L.v > -1 && L.v < 6 && L.a < uc - 5 && L.b > uc + 5)
      .sort((p, q) => Math.abs(p.v) - Math.abs(q.v))[0];
    if (line) ratios.push({ s: t.s, ft, pt: line.g.len, r: line.g.len / ft });
  }
  const agreed = ratios.filter(
    r => ratios.filter(q => Math.abs(q.r / r.r - 1) < 0.005).length >= 3
  );
  const STD = [
    1 / 32,
    1 / 16,
    3 / 32,
    1 / 8,
    3 / 16,
    1 / 4,
    3 / 8,
    1 / 2,
    3 / 4,
    1,
    1.5,
    3,
  ].map(i => i * 72); // inches per foot × 72
  const raw0 = med((agreed.length ? agreed : ratios).map(r => r.r)),
    snap = STD.find(v => raw0 && Math.abs(v / raw0 - 1) < 0.01);
  const ptPerFt = snap || raw0;
  const ft = (pt: number) => (ptPerFt ? pt / ptPerFt : null);
  const fmtFt = (f: number | null) => {
    if (f == null) return null;
    const tot = Math.round(f * 12 * 16) / 16,
      F = Math.floor(tot / 12),
      I = tot - F * 12;
    return (
      F +
      "'-" +
      (Number.isInteger(I) ? I : I.toFixed(2).replace(/\.?0+$/, "")) +
      '"'
    );
  };

  // ---------- grids: long center lines (long-short dashes) with a short name just past one of their ends (the bubble) ----------
  const GRIDNAME =
    /^([A-Z]{1,2}_[A-Z0-9]{1,3}(\.\d)?|[A-Z]{1,2}(\.\d{1,2})?|[A-Z]?\d{1,2}(\.\d{1,2})?)$/;
  const minGrid = 0.12 * Math.max(PW, PH);
  // a center line's dashes alternate long and short; hidden lines' dashes are all one length
  const centerPat = (p: string) => {
    const a = p
      .split(",")
      .map(Number)
      .filter(x => x > 0);
    if (a.length < 4) return false;
    const on = a.filter((_, i) => i % 2 === 0);
    return Math.max(...on) >= 2 * Math.min(...on);
  };
  // CAD may draw one grid line as many pieces: join the pieces on the same line into one extent
  const dashed = [] as Dashed[];
  for (const g of segs
    .filter(g => g.dash && centerPat(g.pat))
    .sort((p, q) => q.len - p.len)) {
    const L = dashed.find(
      l =>
        parallel(l.ang, g.ang, 0.01) &&
        Math.abs(
          (g.x0 - l.ox) * Math.sin(l.ang) - (g.y0 - l.oy) * Math.cos(l.ang)
        ) < 1.5
    );
    if (!L) {
      dashed.push({ ox: g.x0, oy: g.y0, ang: g.ang, a: 0, b: g.len } as Dashed);
      continue;
    }
    const cx = Math.cos(L.ang),
      cy = Math.sin(L.ang),
      t0 = (g.x0 - L.ox) * cx + (g.y0 - L.oy) * cy,
      t1 = (g.x1 - L.ox) * cx + (g.y1 - L.oy) * cy;
    L.a = Math.min(L.a, t0, t1);
    L.b = Math.max(L.b, t0, t1);
  }
  // some CAD exports explode a dashed linetype into separate short solid pieces: a long row of short thin pieces on one
  // line, with gaps between them, is a dashed line too
  {
    const rows: { ox: number; oy: number; ang: number; pieces: G[] }[] = [];
    for (const g of segs.filter(
      g => !g.dash && g.lw < 1 && g.len >= 3 && g.len <= 40
    )) {
      const R = rows.find(
        l =>
          parallel(l.ang, g.ang, 0.01) &&
          Math.abs(
            (g.x0 - l.ox) * Math.sin(l.ang) - (g.y0 - l.oy) * Math.cos(l.ang)
          ) < 1
      );
      if (R) R.pieces.push(g);
      else rows.push({ ox: g.x0, oy: g.y0, ang: g.ang, pieces: [g] });
    }
    for (const R of rows) {
      if (R.pieces.length < 6) continue;
      const cx = Math.cos(R.ang),
        cy = Math.sin(R.ang),
        ts = R.pieces.flatMap(g => [
          (g.x0 - R.ox) * cx + (g.y0 - R.oy) * cy,
          (g.x1 - R.ox) * cx + (g.y1 - R.oy) * cy,
        ]);
      const a = Math.min(...ts),
        b = Math.max(...ts),
        cover = R.pieces.reduce((s, g) => s + g.len, 0) / (b - a);
      if (b - a > minGrid && cover > 0.4 && cover < 0.95)
        dashed.push({ ox: R.ox, oy: R.oy, ang: R.ang, a, b } as Dashed);
    }
  }
  dashed.forEach(l => {
    const cx = Math.cos(l.ang),
      cy = Math.sin(l.ang);
    l.x0 = l.ox + l.a * cx;
    l.y0 = l.oy + l.a * cy;
    l.x1 = l.ox + l.b * cx;
    l.y1 = l.oy + l.b * cy;
    l.len = l.b - l.a;
  });
  for (let i = dashed.length - 1; i >= 0; i--)
    if (dashed[i].len <= minGrid) dashed.splice(i, 1);
  const gridHits: Record<string, Dashed[]> = {};
  for (const t of text) {
    if (!GRIDNAME.test(t.s) || t.h < 6) continue;
    const F = frameOf(t),
      [cx, cy] = F.from(t.w / 2, -0.35 * t.h);
    let best: { g: Dashed; sc: number } | null = null;
    for (const g of dashed) {
      const dx = Math.cos(g.ang),
        dy = Math.sin(g.ang);
      for (const [ex, ey, o] of [
        [g.x0, g.y0, -1],
        [g.x1, g.y1, 1],
      ]) {
        const wx = cx - ex,
          wy = cy - ey,
          along = (wx * dx + wy * dy) * o,
          perp = Math.abs(wx * dy - wy * dx);
        if (along > -5 && along < 4 * t.h + 20 && perp < Math.max(12, t.w)) {
          const sc = Math.max(0, along) + perp;
          if (!best || sc < best.sc) best = { g, sc };
        }
      }
    }
    if (best) (gridHits[t.s] = gridHits[t.s] || []).push(best.g);
  }
  const grids: Grid[] = [];
  for (const [name, gs] of Object.entries(gridHits)) {
    // one line per name: the hit lines plus the dashed lines collinear with them, as one extent
    const g0 = gs[0];
    if (gs.some(g => g !== g0)) continue; // the same name on two different lines: not a grid
    grids.push({
      name,
      ang: g0.ang,
      x0: g0.x0,
      y0: g0.y0,
      x1: g0.x1,
      y1: g0.y1,
      dir: "A",
      at: null,
    });
  }
  const gdir = (g: { ang: number }): "H" | "V" | "A" =>
    Math.abs(Math.sin(g.ang)) < 0.01
      ? "H"
      : Math.abs(Math.cos(g.ang)) < 0.01
        ? "V"
        : "A";
  grids.forEach(g => {
    g.dir = gdir(g);
    g.at =
      g.dir === "H"
        ? (g.y0 + g.y1) / 2
        : g.dir === "V"
          ? (g.x0 + g.x1) / 2
          : null;
  });
  grids.sort((p, q) =>
    p.dir < q.dir ? -1 : p.dir > q.dir ? 1 : (p.at ?? 0) - (q.at ?? 0)
  );
  const { calloutAt, heavyLines, hitAlong, members, columns, unplaced } =
    readMembers({
      centerPat,
      frameOf,
      grids,
      MARKUP_LW,
      parallel,
      ptPerFt,
      rad,
      segs,
      text,
    });
  const { otherViews } = readOtherViews({
    calloutAt,
    heavyLines,
    hitAlong,
    members,
    PH,
    PW,
    segs,
    text,
  });
  // endpoints in a fixed order (left to right, then top to bottom), so results compare across versions
  for (const m of members)
    if (m.x1 < m.x0 - 0.05 || (Math.abs(m.x1 - m.x0) <= 0.05 && m.y1 < m.y0))
      [m.x0, m.y0, m.x1, m.y1] = [m.x1, m.y1, m.x0, m.y0];
  // the same line claimed twice by one label (a mark repeated for clarity) is one member; two labels on one line are two
  const dedup = uniq(
    members,
    m =>
      (m.mark || m.label) +
      "|" +
      [m.x0, m.y0, m.x1, m.y1].map(v => v.toFixed(1)).join(",")
  );
  // where each end lands: grid lines and beam lines crossing within 1 ft
  const ptSeg = (px: number, py: number, a: Line) => {
    const rx = a.x1 - a.x0,
      ry = a.y1 - a.y0,
      L2 = rx * rx + ry * ry;
    const s = Math.max(
      0,
      Math.min(1, ((px - a.x0) * rx + (py - a.y0) * ry) / L2)
    );
    return Math.hypot(px - a.x0 - rx * s, py - a.y0 - ry * s);
  };
  const near = (x: number, y: number, m: Member) => {
    const tol = ptPerFt || 9,
      ang = Math.atan2(m.y1 - m.y0, m.x1 - m.x0);
    const gs = grids
      .filter(
        g =>
          !parallel(g.ang, ang, 0.2) &&
          ptSeg(x, y, {
            x0: g.x0 - (g.x1 - g.x0) * 0.05,
            y0: g.y0 - (g.y1 - g.y0) * 0.05,
            x1: g.x1 + (g.x1 - g.x0) * 0.05,
            y1: g.y1 + (g.y1 - g.y0) * 0.05,
          }) < tol
      )
      .map(g => g.name);
    const bs = dedup
      .filter(
        b =>
          b !== m &&
          b.kind === "beam" &&
          !parallel(Math.atan2(b.y1 - b.y0, b.x1 - b.x0), ang, 0.2) &&
          ptSeg(x, y, b) < tol
      )
      .map(b => "beam " + (b.mark || b.label));
    return [...gs, ...bs];
  };
  const wPerFt = (s: string) => {
    const m = /^W\d+X([\d.]+)$/i.exec(s);
    return m ? +m[1] : null;
  }; // nominal lb/ft = the number after X
  dedup.forEach((m, i) => {
    m.n = i + 1;
    const lenPt = Math.hypot(m.x1 - m.x0, m.y1 - m.y0),
      f = ft(lenPt);
    m.lenFt = f != null ? +f.toFixed(3) : null;
    m.len = fmtFt(m.lenFt);
    const a = (Math.atan2(m.y1 - m.y0, m.x1 - m.x0) * 180) / Math.PI;
    m.dir =
      Math.abs(Math.sin(rad(a))) < 0.01
        ? "H"
        : Math.abs(Math.cos(rad(a))) < 0.01
          ? "V"
          : "A" + a.toFixed(1);
    m.ends = [near(m.x0, m.y0, m), near(m.x1, m.y1, m)];
    const w = m.kind === "beam" ? wPerFt(m.label) : null;
    if (w && m.lenFt) m.liftLb = Math.round(w * m.lenFt);
  });

  const tr = (v: number | null | undefined) => (v != null ? ft(v) : null);
  return {
    page: n,
    sheet: { wIn: +(PW / 72).toFixed(1), hIn: +(PH / 72).toFixed(1) },
    v: READER_VERSION,
    scale: {
      ptPerFt: ptPerFt ? +ptPerFt.toFixed(3) : ptPerFt,
      inchesPerFoot: ptPerFt ? +(ptPerFt / 72).toFixed(4) : ptPerFt,
      from: ratios.length + " dimension strings",
      agreed: agreed.length,
    },
    grids: grids.map(g => ({
      name: g.name,
      dir: g.dir,
      at: g.at != null ? +g.at.toFixed(2) : null,
      x0: +g.x0.toFixed(1),
      y0: +g.y0.toFixed(1),
      x1: +g.x1.toFixed(1),
      y1: +g.y1.toFixed(1),
    })),
    members: dedup.map(m => {
      const t = m.trimmed ? tr(m.trimmed) : undefined;
      return {
        n: m.n!,
        kind: m.kind,
        mark: m.mark,
        label: m.label,
        dir: m.dir!,
        len: m.len ?? null,
        lenFt: m.lenFt ?? null,
        ends: m.ends!,
        ...(m.liftLb ? { liftLb: m.liftLb } : {}),
        ...(m.trimmed ? { trimmedFt: t != null ? +t.toFixed(2) : null } : {}),
        ...(m.via ? { via: m.via } : {}),
        ...(m.desc ? { desc: m.desc } : {}),
        at: [
          +m.x0.toFixed(1),
          +m.y0.toFixed(1),
          +m.x1.toFixed(1),
          +m.y1.toFixed(1),
        ] as [number, number, number, number],
      };
    }),
    columns,
    otherViews,
    unplaced,
  };
}
