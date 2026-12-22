/** Snapping: finds the drawing's line ends, crossings, midpoints and lines near the pointer. Page units throughout. */
import type { Seg } from "../pdf";
import { dist, nearestOn, type P2 } from "./marks";

export type SnapKind = "end" | "cross" | "mid" | "line";
export type Snap = { p: P2; kind: SnapKind };
export type Line = [P2, P2];
export type SnapIndex = {
  near: (p: P2, tol: number, extra?: Line[]) => Snap | null;
};

/** Where two pieces cross, or null. */
function crossing([a, b]: Line, [c, d]: Line): P2 | null {
  const rx = b[0] - a[0],
    ry = b[1] - a[1],
    sx = d[0] - c[0],
    sy = d[1] - c[1],
    k = rx * sy - ry * sx;
  if (Math.abs(k) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / k,
    u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / k;
  return t < 0 || t > 1 || u < 0 || u > 1
    ? null
    : [a[0] + rx * t, a[1] + ry * t];
}

/** The best snap among these lines: an end or a crossing first, then a midpoint, then the nearest line. */
function best(lines: Line[], p: P2, tol: number): Snap | null {
  const near = { point: tol, mid: tol, line: tol };
  const found: { point?: Snap; mid?: Snap; line?: Snap } = {};
  const take = (as: keyof typeof near, q: P2, kind: SnapKind) => {
    const d = dist(p, q);
    if (d >= near[as]) return;
    near[as] = d;
    found[as] = { p: q, kind };
  };
  const close: Line[] = [];
  for (const [a, b] of lines) {
    const q = nearestOn(p, a, b);
    if (dist(p, q) > tol) continue;
    // enough to find the crossings under the pointer without comparing a whole hatch with itself
    if (close.length < 40) close.push([a, b]);
    take("point", a, "end");
    take("point", b, "end");
    take("mid", [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], "mid");
    take("line", q, "line");
  }
  for (let i = 0; i < close.length; i++)
    for (let j = i + 1; j < close.length; j++) {
      const x = crossing(close[i], close[j]);
      if (x) take("point", x, "cross");
    }
  return found.point ?? found.mid ?? found.line ?? null;
}

/** Sorts the page's lines into a grid once, so a pointer move looks only at the lines around it. */
export function snapIndex(segs: Seg[], W: number, H: number): SnapIndex {
  const cell = Math.max(W, H, 1) / 120;
  const grid = new Map<string, number[]>();
  segs.forEach((s, i) => {
    const L = Math.hypot(s[2] - s[0], s[3] - s[1]);
    if (L < 0.5) return;
    // half-cell steps miss at most a corner of a cell, and a lookup reads the cells around it too
    const n = Math.max(1, Math.ceil(L / (cell / 2)));
    let last = "";
    for (let j = 0; j <= n; j++) {
      const x = s[0] + ((s[2] - s[0]) * j) / n,
        y = s[1] + ((s[3] - s[1]) * j) / n;
      if (x < -cell || y < -cell || x > W + cell || y > H + cell) continue;
      const c = Math.floor(x / cell) + "," + Math.floor(y / cell);
      if (c === last) continue;
      last = c;
      const at = grid.get(c);
      if (at) at.push(i);
      else grid.set(c, [i]);
    }
  });
  return {
    near(p, tol, extra = []) {
      const reach = Math.min(3, Math.ceil(tol / cell)),
        cx = Math.floor(p[0] / cell),
        cy = Math.floor(p[1] / cell),
        seen = new Set<number>();
      for (let x = cx - reach; x <= cx + reach; x++)
        for (let y = cy - reach; y <= cy + reach; y++)
          for (const i of grid.get(x + "," + y) ?? []) seen.add(i);
      const lines = [...seen].map(
        (i): Line => [
          [segs[i][0], segs[i][1]],
          [segs[i][2], segs[i][3]],
        ]
      );
      return best([...lines, ...extra], p, tol);
    },
  };
}
