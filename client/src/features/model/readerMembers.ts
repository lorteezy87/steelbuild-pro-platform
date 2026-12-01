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
import type { PageText } from "../drawings/pdf";
import {
  type Kind,
  type ReadColumn,
  type ReadUnplaced,
  type T,
  type G,
  type Line,
  type Grid,
  type Member,
} from "./readerTypes";

export function readMembers({
  centerPat,
  frameOf,
  grids,
  MARKUP_LW,
  parallel,
  ptPerFt,
  rad,
  segs,
  text,
}: {
  centerPat: (p: string) => boolean;
  frameOf: (t: import("@/features/drawings/pdf").PageText) => {
    to: (x: number, y: number) => [number, number];
    from: (u: number, v: number) => [number, number];
  };
  grids: Grid[];
  MARKUP_LW: 4;
  parallel: (a: number, b: number, tol?: number) => boolean;
  ptPerFt: number | null;
  rad: (d: number) => number;
  segs: G[];
  text: import("@/features/drawings/pdf").PageText[];
}) {
  // ---------- members: a mark or size label, the text stacked with it, and the line just outside that block ----------
  const JOIST =
    /^(T|J|K|LH|DLH|JG)\d{1,4}[A-Z]?$|^\d{1,2}(K|KCS|LH|DLH)\d{0,2}$/; // a mark (T12, J145) or a series designation (22K, 28LH05)
  const GIRDER = /^\d{2}(G|BG|VG)\d{0,2}$/; // a joist girder designation (28G): drawn and carried like a beam
  // a size: the v4 forms first (unchanged), then angles, double angles, fractional HSS, pipe, plate/flat bar and tees. A
  // bracketed note may follow ("W16X31 [ 27 ]"), or a double angle's leg note (LLBB); free text may not ("W24x76 - ____ lbs"
  // is a markup)
  const D = String.raw`(?:\d+-\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+)`;
  const SIZE = new RegExp(
    String.raw`^((?:W|HSS|MC|C|WT|S|HP)\d+(?:\.\d+)?X[\d./]+(?:X[\d./]*)?|HSS${D}X${D}(?:X${D})?|2?L${D}X${D}X${D}|PIPE\s?${D}\s?(?:STD|XS|XXS)|(?:PL|FB)${D}X${D}(?:X${D})?|(?:M|MT|ST)\d+(?:\.\d+)?X[\d./]+)(?=$|\s*[[(]|\s*(?:LL|SL)(?:BB|V|H)\b)`,
    "i"
  );
  const MARK2 = /^\d{0,3}[A-Z]{1,4}\d{1,5}[A-Z]?$/; // any piece-mark form, read only directly above a beam's size
  const DESC_SKIP =
    /^(?:HSS|W|L|2L|C|MC|PIPE|PL|WT|TYP\.?|ABOVE|BELOW|SIM\.?|NOTE|EQ|DN|UP)$/;
  const gridNames = new Set(grids.map(g => g.name));
  const MARK = /^\d{0,3}[A-Z]{1,3}\d{3,5}[A-Z]?(\(\?\))?$/;
  const solid = segs.filter(g => !g.dash && g.lw < MARKUP_LW);
  const thinLines = solid.filter(g => g.lw < 1 && g.len > 3);
  const ptSegG = (px: number, py: number, a: Line) => {
    const rx = a.x1 - a.x0,
      ry = a.y1 - a.y0,
      L2 = rx * rx + ry * ry;
    const s = Math.max(
      0,
      Math.min(1, ((px - a.x0) * rx + (py - a.y0) * ry) / L2)
    );
    return Math.hypot(px - a.x0 - rx * s, py - a.y0 - ry * s);
  };
  const members: Member[] = [],
    unplaced: ReadUnplaced[] = [],
    columns: ReadColumn[] = [];
  // where segment g crosses the line through (px,py) along (dx,dy): the parameter along that line, or null
  const hitAlong = (
    px: number,
    py: number,
    dx: number,
    dy: number,
    g: G,
    tol = 0
  ) => {
    const sx = g.x1 - g.x0,
      sy = g.y1 - g.y0,
      den = dx * sy - dy * sx;
    if (Math.abs(den) < 1e-9) return null;
    const qx = g.x0 - px,
      qy = g.y0 - py,
      t = (qx * sy - qy * sx) / den,
      u = (qx * dy - qy * dx) / den;
    const e = 0.01 + tol / (g.len || 1);
    return u >= -e && u <= 1 + e ? t : null;
  };
  const heavyLines = solid.filter(g => g.lw > 1 && g.len > 30);
  const calloutAt = new Map<Member, [number, number]>();
  // a span callout ("HSS3-1/2X3-1/2X1/4 (7 PLC'S)") written along a dimension line names the members the dimension crosses:
  // exactly n heavy lines (a doubled line is one member) crossing it, each running between the first heavy lines across it
  // on either side (its supports, past any CAD breaks). dim: whether such a dimension line is there at all.
  const spanOf = (
    t: T,
    F: ReturnType<typeof frameOf>,
    top: number,
    bottom: number,
    n: number
  ): { dim: boolean; why?: string; lines?: Line[]; lw?: number } => {
    const h = t.h,
      uc = t.w / 2,
      reach = ptPerFt ? 80 * ptPerFt : 1500;
    const dims = thinLines
      .filter(g => parallel(g.ang, rad(t.rot)) && g.len > 2 * h)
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
      .filter(
        L =>
          L.v > top - 0.6 * h - 2 &&
          L.v < bottom + 0.8 * h + 2 &&
          (L.v > 0 || L.v < -h) &&
          L.a < uc &&
          L.b > uc
      )
      .sort((p, q) => Math.abs(p.v) - Math.abs(q.v));
    for (const { g: d } of dims) {
      const dx = d.x1 - d.x0,
        dy = d.y1 - d.y0;
      const hits = heavyLines
        .filter(g => Math.abs(Math.sin(g.ang - d.ang)) > 0.97)
        .map(g => ({ g, s: hitAlong(d.x0, d.y0, dx, dy, g) }))
        .filter(
          (x): x is { g: G; s: number } =>
            x.s != null && x.s > -0.02 && x.s < 1.02
        )
        .sort((p, q) => p.s - q.s);
      const groups: { g: G; s: number }[][] = [];
      for (const x of hits) {
        const last = groups[groups.length - 1];
        if (
          last &&
          (x.s - last[last.length - 1].s) * d.len <= Math.max(2, 0.6 * h)
        )
          last.push(x);
        else groups.push([x]);
      }
      if (!groups.length) continue;
      if (groups.length !== n)
        return {
          dim: true,
          why:
            n + " places, but " + groups.length + " lines cross its dimension",
        };
      const lines: Line[] = [];
      for (const grp of groups) {
        const ref = grp.reduce((a, b) => (b.g.len > a.g.len ? b : a)).g,
          s = grp.reduce((a, b) => a + b.s, 0) / grp.length,
          px = d.x0 + dx * s,
          py = d.y0 + dy * s,
          ux = Math.cos(ref.ang),
          uy = Math.sin(ref.ang);
        const ts = heavyLines
          .filter(g => Math.abs(Math.sin(g.ang - ref.ang)) > 0.5)
          .map(g => hitAlong(px, py, ux, uy, g))
          .filter((v): v is number => v != null);
        const lo = ts
            .filter(v => v < -0.5 && v > -reach)
            .sort((a, b) => b - a)[0],
          hi = ts.filter(v => v > 0.5 && v < reach).sort((a, b) => a - b)[0];
        if (lo == null || hi == null)
          return {
            dim: true,
            why: n + " places: no support found on one side of a member",
          };
        if (hi - lo < Math.max(40, ptPerFt ? 2 * ptPerFt : 0))
          return { dim: true, why: n + " places: a member shorter than 2 ft" };
        lines.push({
          x0: px + ux * lo,
          y0: py + uy * lo,
          x1: px + ux * hi,
          y1: py + uy * hi,
        });
      }
      return { dim: true, lines, lw: groups[0][0].g.lw };
    }
    return { dim: false };
  };
  for (const t of text) {
    const sm = SIZE.exec(t.s);
    const kind: Kind | null = JOIST.test(t.s)
      ? "joist"
      : sm || GIRDER.test(t.s)
        ? "beam"
        : null;
    if (!kind) continue;
    const label = (sm ? sm[1] : t.s).toUpperCase().replace(/\s+/g, ""),
      F = frameOf(t),
      h = t.h,
      w = t.w;
    // the label block: rows of text at the same angle, each within ~one line of the last, overlapping it along the text
    const rows: { o: T; v: number; u: number }[] = [{ o: t, v: 0, u: 0 }];
    for (let pass = 0; pass < 2; pass++)
      for (const o of text) {
        if (
          rows.some(r => r.o === o) ||
          Math.abs(o.rot - t.rot) > 2 ||
          rows.length >= 4
        )
          continue;
        const [u, v] = F.to(o.x, o.y);
        if (u + o.w < -0.2 * w || u > 1.2 * w) continue;
        if (
          rows.some(
            r =>
              (Math.abs(v - r.v) < 1.35 * h && Math.abs(v - r.v) > 0.5 * h) ||
              (Math.abs(v - r.v) <= 0.5 * h &&
                u + o.w < 0 &&
                u + o.w > -1.5 * h)
          )
        )
          rows.push({ o, v, u });
      }
    const top = Math.min(...rows.map(r => r.v)) - h,
      bottom = Math.max(...rows.map(r => r.v));
    const markRow =
      rows
        .filter(r => r.o !== t && MARK.test(r.o.s))
        .sort((p, q) => Math.abs(p.v + h) - Math.abs(q.v + h))[0] ??
      (kind === "beam"
        ? rows
            .filter(
              r =>
                r.o !== t &&
                r.v < -0.55 * h &&
                r.v > -1.45 * h &&
                MARK2.test(r.o.s) &&
                !SIZE.test(r.o.s) &&
                !gridNames.has(r.o.s)
            )
            .sort((p, q) => Math.abs(p.v + h) - Math.abs(q.v + h))[0]
        : undefined);
    // the row under the size describes the piece (FRAME, COLUMN, ANGLE_ASM): notes in brackets are not part of it
    const descRow = rows
      .filter(r => r.o !== t && r.v > 0.5 * h && r.v < 1.45 * h)
      .sort((p, q) => p.v - q.v)[0];
    const descTxt = descRow
      ? descRow.o.s
          .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
          .replace(/_/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .toUpperCase()
      : "";
    const desc =
      kind === "beam" &&
      /^[A-Z][A-Z .&/-]{1,31}$/.test(descTxt) &&
      !DESC_SKIP.test(descTxt)
        ? descTxt
        : undefined;
    const D1 = desc ? { desc } : {};
    const count = [t, ...rows.map(r => r.o)]
      .map(o => /\b(\d{1,3})\s*(?:PLC['’]?S|PLCS|PLACES|PL['’]S)\b/i.exec(o.s))
      .find(Boolean);
    const pref = (g: G) =>
      kind === "beam" ? (g.lw > 1 ? 0 : 1) : g.lw <= 1 ? 0 : 1; // beams are drawn heavier than joists
    const dist = (v: number) => (v < -h ? -h - v : v > 0 ? v : 0); // from the label's own letters
    const cands: { g: G; v: number; d: number }[] = [];
    for (const g of solid) {
      if (!parallel(g.ang, rad(t.rot)) || g.len <= Math.max(40, 1.2 * w))
        continue;
      if (kind === "joist" && ptPerFt && g.len < 8 * ptPerFt) continue; // no joist spans less than about 8 ft
      const p = F.to(g.x0, g.y0),
        q = F.to(g.x1, g.y1),
        v = (p[1] + q[1]) / 2,
        uc = w / 2;
      if (Math.min(p[0], q[0]) > uc || Math.max(p[0], q[0]) < uc) continue;
      const inWindow =
        (v > top - 0.6 * h - 2 && v < bottom + 0.8 * h + 2) ||
        (v > -(h + 6) && v < 8);
      if (!inWindow) continue;
      // a line through the letters is a weaker match than one just outside them, but some joist marks are drawn right
      // over their own line
      const through = v > -0.8 * h && v < -0.15 * h;
      cands.push({
        g,
        v,
        d: through ? Math.round(0.5 * h) : Math.round(dist(v)),
      });
    }
    // a series label (22K, 32LH) beside a hidden (evenly dashed) joist line is a joist by others, shown for reference
    if (kind === "joist" && /^\d/.test(t.s)) {
      const best = cands.length ? Math.min(...cands.map(c => c.d)) : Infinity;
      const hidden = segs.some(
        g =>
          g.dash &&
          !centerPat(g.pat) &&
          parallel(g.ang, rad(t.rot)) &&
          g.len > Math.max(40, 1.2 * w) &&
          (() => {
            const p = F.to(g.x0, g.y0),
              q = F.to(g.x1, g.y1),
              v = (p[1] + q[1]) / 2;
            return (
              Math.min(p[0], q[0]) <= w / 2 &&
              Math.max(p[0], q[0]) >= w / 2 &&
              v > -(h + 6) &&
              v < 8 &&
              Math.round(dist(v)) <= best
            );
          })()
      );
      if (hidden) {
        unplaced.push({
          label: t.s,
          kind,
          mark: null,
          note: "joist by others (dashed)",
        });
        continue;
      }
    }
    const mark = markRow ? markRow.o.s : null;
    // a column's piece mark has C before its number (C1131, 502C2003), or its description says COLUMN or POST: a column
    // callout, not a beam on the line beside it
    if (
      (mark && /^\d{0,3}C\d/.test(mark)) ||
      (desc && /\b(COLUMN|POST)\b/.test(desc))
    ) {
      columns.push({
        mark: mark || "",
        label,
        x: +t.x.toFixed(1),
        y: +t.y.toFixed(1),
        ...D1,
      });
      continue;
    }
    if (kind === "beam" && count && +count[1] >= 2) {
      const sp = spanOf(t, F, top, bottom, +count[1]);
      if (sp.dim) {
        if (sp.lines)
          for (const L of sp.lines)
            members.push({
              kind,
              label,
              mark,
              ...L,
              lw: sp.lw ?? 1,
              src: { x: (L.x0 + L.x1) / 2, y: (L.y0 + L.y1) / 2 },
              ...D1,
            });
        else
          unplaced.push({
            label,
            kind,
            mark,
            x: +t.x.toFixed(1),
            y: +t.y.toFixed(1),
            rot: t.rot,
            note: sp.why,
            ...D1,
          });
        continue;
      }
    }
    let c: { g: G } | undefined = cands.sort(
        (p, q) => pref(p.g) - pref(q.g) || p.d - q.d || q.g.len - p.g.len
      )[0],
      via: "leader" | null = null,
      tipAt: [number, number] | null = null;
    // a callout away from its member points at it with a leader: a thin line from the end of the label block to a
    // member line (one or two legs)
    if (!c) {
      const ends = [F.from(-2, -h / 2), F.from(w + 2, -h / 2)];
      // an angle or plate callout's leader often starts at its mark, the top row
      if (markRow)
        ends.push(
          F.from(markRow.u - 2, markRow.v - markRow.o.h / 2),
          F.from(markRow.u + markRow.o.w + 2, markRow.v - markRow.o.h / 2)
        );
      for (const [ex, ey] of ends) {
        let leg = thinLines.find(
          g =>
            Math.min(
              Math.hypot(g.x0 - ex, g.y0 - ey),
              Math.hypot(g.x1 - ex, g.y1 - ey)
            ) < Math.max(4, 0.4 * h)
        );
        let tip: [number, number] | null = null,
          from: [number, number] = [ex, ey],
          lastAng = 0;
        for (let hop = 0; leg && hop < 2; hop++) {
          const far: [number, number] =
            Math.hypot(leg.x0 - from[0], leg.y0 - from[1]) <
            Math.hypot(leg.x1 - from[0], leg.y1 - from[1])
              ? [leg.x1, leg.y1]
              : [leg.x0, leg.y0];
          tip = far;
          lastAng = leg.ang;
          const prev: G = leg;
          leg = thinLines.find(
            g =>
              g !== prev &&
              !parallel(g.ang, prev.ang, 0.05) &&
              Math.min(
                Math.hypot(g.x0 - far[0], g.y0 - far[1]),
                Math.hypot(g.x1 - far[0], g.y1 - far[1])
              ) < 1.5
          );
          from = far;
        }
        if (!tip) continue;
        const tp = tip;
        // the tip must land along the line, not at an end, where a leader usually points at a column or a connection
        const along = (g: G) => {
          const rx = g.x1 - g.x0,
            ry = g.y1 - g.y0;
          return (
            ((tp[0] - g.x0) * rx + (tp[1] - g.y0) * ry) / (rx * rx + ry * ry)
          );
        };
        // and a leader meets its member at an angle: a line running on along the leader's last leg is not the target
        const hit = solid
          .filter(
            g =>
              g.lw > 1 &&
              g.len > 40 &&
              ptSegG(tp[0], tp[1], g) < 4 &&
              along(g) > 0.08 &&
              along(g) < 0.92 &&
              !parallel(g.ang, lastAng, 0.3)
          )
          .sort((p, q) => q.len - p.len)[0];
        if (hit) {
          c = { g: hit };
          via = "leader";
          tipAt = tp;
          break;
        }
      }
    }
    if (!c) {
      unplaced.push({
        label,
        kind,
        mark,
        x: +t.x.toFixed(1),
        y: +t.y.toFixed(1),
        rot: t.rot,
        ...D1,
      });
      continue;
    }
    const [sx, sy] = via
      ? [c.g.x0 + (c.g.x1 - c.g.x0) / 2, c.g.y0 + (c.g.y1 - c.g.y0) / 2]
      : F.from(w / 2, 0);
    // v5: where the callout lands on its line, for the angle check after all members are read
    const placed: Member = {
      kind,
      label,
      mark,
      x0: c.g.x0,
      y0: c.g.y0,
      x1: c.g.x1,
      y1: c.g.y1,
      lw: c.g.lw,
      src: { x: sx, y: sy },
      ...(via ? { via } : {}),
      ...D1,
    };
    calloutAt.set(placed, tipAt ?? [sx, sy]);
    members.push(placed);
  }
  // a joist stops at its supports: from the label, the first heavy line crossing it on each side (a beam or wall);
  // past that, the drawn line is an extension line or a top-chord extension
  {
    const heavy = segs.filter(g => g.lw > 1 && g.lw < MARKUP_LW && g.len > 30);
    const cross = (m: Line, g: G) => {
      // parameter along m where g crosses it, or null
      const rx = m.x1 - m.x0,
        ry = m.y1 - m.y0,
        sx = g.x1 - g.x0,
        sy = g.y1 - g.y0,
        den = rx * sy - ry * sx;
      if (
        Math.abs(den) < 1e-9 ||
        Math.abs(Math.sin(Math.atan2(ry, rx) - g.ang)) < 0.5
      )
        return null;
      const qx = g.x0 - m.x0,
        qy = g.y0 - m.y0,
        s = (qx * sy - qy * sx) / den,
        u = (qx * ry - qy * rx) / den;
      return u >= -0.01 && u <= 1.01 && s > -0.01 && s < 1.01 ? s : null;
    };
    for (const m of members) {
      if (m.kind !== "joist") continue;
      const L = Math.hypot(m.x1 - m.x0, m.y1 - m.y0),
        sc =
          ((m.src.x - m.x0) * (m.x1 - m.x0) +
            (m.src.y - m.y0) * (m.y1 - m.y0)) /
          (L * L);
      const ss = heavy
        .map(g => cross(m, g))
        .filter((s): s is number => s != null);
      const lo = ss.filter(s => s < sc).sort((a, b) => b - a)[0],
        hi = ss.filter(s => s > sc).sort((a, b) => a - b)[0];
      const ax = m.x0,
        ay = m.y0,
        bx = m.x1,
        by = m.y1;
      let trimmed = 0;
      if (lo != null && lo * L > 2) {
        trimmed += lo * L;
        m.x0 = ax + (bx - ax) * lo;
        m.y0 = ay + (by - ay) * lo;
      }
      if (hi != null && (1 - hi) * L > 2) {
        trimmed += (1 - hi) * L;
        m.x1 = ax + (bx - ax) * hi;
        m.y1 = ay + (by - ay) * hi;
      }
      if (trimmed) m.trimmed = trimmed;
    }
  }
  // a line that already carries its own label is that member: a leader landing on it points at something else there
  for (let i = members.length - 1; i >= 0; i--) {
    const m = members[i];
    if (m.via !== "leader") continue;
    const same = (o: Member) =>
      o !== m &&
      !o.via &&
      Math.abs(o.x0 - m.x0) +
        Math.abs(o.y0 - m.y0) +
        Math.abs(o.x1 - m.x1) +
        Math.abs(o.y1 - m.y1) <
        1;
    const flip = (o: Member) =>
      o !== m &&
      !o.via &&
      Math.abs(o.x0 - m.x1) +
        Math.abs(o.y0 - m.y1) +
        Math.abs(o.x1 - m.x0) +
        Math.abs(o.y1 - m.y0) <
        1;
    if (members.some(o => same(o) || flip(o))) {
      unplaced.push({
        label: m.label,
        kind: m.kind,
        mark: m.mark,
        note: "leader to a labelled line",
        ...(m.desc ? { desc: m.desc } : {}),
      });
      members.splice(i, 1);
    }
  }
  return { calloutAt, heavyLines, hitAlong, members, columns, unplaced };
}
