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
import { type ReadOther, type G, type Member } from "./readerTypes";

export function readOtherViews({
  calloutAt,
  heavyLines,
  hitAlong,
  members,
  PH,
  PW,
  segs,
  text,
}: {
  calloutAt: Map<Member, [number, number]>;
  heavyLines: G[];
  hitAlong: (
    px: number,
    py: number,
    dx: number,
    dy: number,
    g: G,
    tol?: number
  ) => number | null;
  members: Member[];
  PH: number;
  PW: number;
  segs: G[];
  text: import("@/features/drawings/pdf").PageText[];
}) {
  // ---------- views: a detail, section or elevation drawn on the same sheet repeats plan members at other places ----------
  // Each view is a separate patch of linework with whitespace around it. The plan is the patch holding the most members;
  // members in another patch whose title says DETAIL, SECTION or ELEVATION are set aside, not read as plan members.
  const otherViews: ReadOther[] = [];
  {
    const CELL = 12,
      GW = Math.ceil(PW / CELL) + 1,
      GH = Math.ceil(PH / CELL) + 1,
      occ = new Uint8Array(GW * GH);
    const edge = 0.03 * Math.min(PW, PH),
      nearEdge = (x: number, y: number) =>
        x < edge || y < edge || x > PW - edge || y > PH - edge;
    for (const g of segs) {
      if (nearEdge(g.x0, g.y0) && nearEdge(g.x1, g.y1)) continue; // the sheet border
      if (g.len > 0.5 * Math.min(PW, PH)) continue; // frame and title-block lines would join every view; the plan has plenty else
      const k = Math.max(1, Math.ceil(g.len / (CELL / 2)));
      for (let i = 0; i <= k; i++) {
        const x = g.x0 + ((g.x1 - g.x0) * i) / k,
          y = g.y0 + ((g.y1 - g.y0) * i) / k;
        occ[Math.floor(y / CELL) * GW + Math.floor(x / CELL)] = 1;
      }
    }
    const comp = new Int32Array(GW * GH).fill(-1),
      boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let s0 = 0; s0 < occ.length; s0++) {
      if (!occ[s0] || comp[s0] >= 0) continue;
      const id = boxes.length,
        box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
        q = [s0];
      comp[s0] = id;
      while (q.length) {
        const c = q.pop()!,
          cx = c % GW,
          cy = (c - cx) / GW;
        box.x0 = Math.min(box.x0, cx * CELL);
        box.y0 = Math.min(box.y0, cy * CELL);
        box.x1 = Math.max(box.x1, (cx + 1) * CELL);
        box.y1 = Math.max(box.y1, (cy + 1) * CELL);
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            // gaps up to ~2 cells still join
            const nx = cx + dx,
              ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
            const nb = ny * GW + nx;
            if (occ[nb] && comp[nb] < 0) {
              comp[nb] = id;
              q.push(nb);
            }
          }
      }
      boxes.push(box);
    }
    const viewOf = (m: Member) => {
      const x = (m.x0 + m.x1) / 2,
        y = (m.y0 + m.y1) / 2;
      return comp[Math.floor(y / CELL) * GW + Math.floor(x / CELL)];
    };
    const count: Record<string, number> = {};
    members.forEach(m => {
      const v = viewOf(m);
      count[v] = (count[v] || 0) + 1;
    });
    const main = +(Object.entries(count).sort(
      (a, b) => b[1] - a[1]
    )[0]?.[0] as string);
    const TITLE = /\b(DETAIL|SECTION|ELEVATION)\b/i;
    const titled: Record<number, string> = {};
    for (const v of Object.keys(count).map(Number)) {
      if (v === main || v < 0) continue;
      const b = boxes[v],
        hgt = b.y1 - b.y0;
      const t = text.find(
        t =>
          TITLE.test(t.s) &&
          t.h >= 9 &&
          t.x > b.x0 - 60 &&
          t.x < b.x1 + 60 &&
          t.y > b.y1 - 0.15 * hgt &&
          t.y < b.y1 + 120
      );
      if (t) titled[v] = t.s;
    }
    for (let i = members.length - 1; i >= 0; i--) {
      const v = viewOf(members[i]);
      if (titled[v]) {
        otherViews.push({
          label: members[i].label,
          mark: members[i].mark,
          view: titled[v],
          ...(members[i].desc ? { desc: members[i].desc } : {}),
        });
        members.splice(i, 1);
      }
    }
  }
  // v5: an angle (L, 2L) callout names the line it lands on, but that line may run on through the frames the angle spans
  // between. An angle clearly longer than the usual length of its size and mark on this sheet is cut at the nearest heavy
  // lines across it on either side of where its callout lands, when that gives the usual length; otherwise it stays as read.
  {
    const lenOf = (m: Member) => Math.hypot(m.x1 - m.x0, m.y1 - m.y0);
    const groups: Record<string, Member[]> = {};
    for (const m of members)
      if (/^2?L/.test(m.label))
        (groups[m.label + "|" + (m.mark ?? "")] ||= []).push(m);
    for (const ms of Object.values(groups)) {
      if (ms.length < 3) continue;
      const ls = ms.map(lenOf).sort((p, q) => p - q),
        md = ls[Math.floor(ls.length / 2)];
      for (const m of ms) {
        const len = lenOf(m),
          at0 = calloutAt.get(m);
        if (len < 1.3 * md || !at0) continue;
        const ux = (m.x1 - m.x0) / len,
          uy = (m.y1 - m.y0) / len,
          ang = Math.atan2(uy, ux),
          at = (at0[0] - m.x0) * ux + (at0[1] - m.y0) * uy;
        const ts = heavyLines
          .filter(g => Math.abs(Math.sin(g.ang - ang)) > 0.5)
          .map(g => hitAlong(m.x0, m.y0, ux, uy, g, 7))
          .filter(
            (v): v is number => v != null && v > 0.02 * len && v < 0.98 * len
          );
        const lo = ts.filter(v => v < at).sort((p, q) => q - p)[0],
          hi = ts.filter(v => v > at).sort((p, q) => p - q)[0];
        const a0 = lo ?? 0,
          a1 = hi ?? len;
        if ((lo != null || hi != null) && Math.abs(a1 - a0 - md) <= 0.15 * md) {
          const [x0, y0] = [m.x0, m.y0];
          [m.x0, m.y0, m.x1, m.y1] = [
            x0 + ux * a0,
            y0 + uy * a0,
            x0 + ux * a1,
            y0 + uy * a1,
          ];
        }
      }
    }
  }
  // A view drawn close to the plan joins its linework, so also: a piece mark names one piece design, and the same mark
  // drawn again at a clearly different length far across the sheet is a copy in another view (the copy farther from the
  // bulk of the members). Where two or more such copies sit together, everything in their area is that view.
  {
    const L = (m: Member) => Math.hypot(m.x1 - m.x0, m.y1 - m.y0),
      mid = (m: Member) => [(m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2];
    const cx =
        members.reduce((s, m) => s + mid(m)[0], 0) / (members.length || 1),
      cy = members.reduce((s, m) => s + mid(m)[1], 0) / (members.length || 1);
    const fromC = (m: Member) => Math.hypot(mid(m)[0] - cx, mid(m)[1] - cy),
      far = 0.25 * Math.max(PW, PH);
    const byMark: Record<string, Member[]> = {};
    members.forEach(m => {
      if (m.mark) (byMark[m.mark] = byMark[m.mark] || []).push(m);
    });
    const away = new Set<Member>();
    for (const ms of Object.values(byMark))
      for (const a of ms)
        for (const b of ms) {
          if (a === b || Math.max(L(a), L(b)) <= 1.1 * Math.min(L(a), L(b)))
            continue;
          if (Math.hypot(mid(a)[0] - mid(b)[0], mid(a)[1] - mid(b)[1]) > far)
            away.add(fromC(a) > fromC(b) ? a : b);
        }
    // v5: a piece at its mark's usual length is not a copy. When most pieces of a mark share one length, one misread piece
    // of another length (a label on a line that runs through two bays) must not send the rest of the mark away.
    const usualAll = new Set<Member>();
    for (const ms of Object.values(byMark)) {
      if (ms.length < 3) continue;
      const ls = ms.map(L).sort((p, q) => p - q),
        md = ls[Math.floor(ls.length / 2)],
        usual = ms.filter(m => Math.abs(L(m) - md) <= 0.1 * md);
      if (usual.length * 3 >= ms.length * 2)
        usual.forEach(m => {
          away.delete(m);
          usualAll.add(m);
        });
    }
    if (away.size >= 2) {
      const A = [...away],
        rb = {
          x0: Math.min(...A.flatMap(m => [m.x0, m.x1])) - 20,
          y0: Math.min(...A.flatMap(m => [m.y0, m.y1])) - 20,
          x1: Math.max(...A.flatMap(m => [m.x0, m.x1])) + 20,
          y1: Math.max(...A.flatMap(m => [m.y0, m.y1])) + 20,
        };
      const inRb = (m: Member) => {
        const [x, y] = mid(m);
        return x >= rb.x0 && x <= rb.x1 && y >= rb.y0 && y <= rb.y1;
      };
      // v5: a view of copies holds copies, not pieces at their usual length: an area that does is part of the plan
      if (![...usualAll].some(inRb))
        for (let i = members.length - 1; i >= 0; i--) {
          const [x, y] = mid(members[i]);
          if (x >= rb.x0 && x <= rb.x1 && y >= rb.y0 && y <= rb.y1) {
            otherViews.push({
              label: members[i].label,
              mark: members[i].mark,
              view: "copies of plan marks",
              ...(members[i].desc ? { desc: members[i].desc } : {}),
            });
            members.splice(i, 1);
          }
        }
    }
  }
  return { otherViews };
}
