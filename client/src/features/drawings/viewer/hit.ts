/** Finding markups under the pointer or in a selection box. Page units. */
import {
  bbox,
  corners,
  dist,
  lookOf,
  nearestOn,
  toPage,
  type Bounds,
  type MarkLike,
  type P2,
} from "./marks";
import { LINE_HEIGHT, fontSize, leaderOf, textBox, textWidth } from "./words";

/** A markup's box: its points' box, or for text the words it shows (they scale with the sheet). */
export function markBounds(m: MarkLike, W: number, H: number): Bounds {
  const pts = toPage(m.points, W, H);
  if (m.kind === "text" && pts.length) {
    const fs = fontSize(W, H, m.style?.size),
      rows = (m.note || "").split("\n");
    return {
      x: pts[0][0],
      y: pts[0][1] - fs * 1.1,
      w: Math.max(fs, ...rows.map(t => textWidth(t, fs * 1.05))),
      h: fs * (1.4 + (rows.length - 1) * LINE_HEIGHT),
    };
  }
  if (m.kind === "note" && pts.length) {
    const s = Math.max(W, H) * 0.006;
    return { x: pts[0][0] - s, y: pts[0][1] - s * 3, w: 2 * s, h: s * 3 };
  }
  return bbox(pts);
}

export function ellipsePoints(b: Bounds, n = 48): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (2 * Math.PI * i) / n;
    return [
      b.x + (b.w / 2) * (1 + Math.cos(t)),
      b.y + (b.h / 2) * (1 + Math.sin(t)),
    ];
  });
}

export const inBox = (p: P2, b: Bounds, tol = 0) =>
  p[0] >= b.x - tol &&
  p[0] <= b.x + b.w + tol &&
  p[1] >= b.y - tol &&
  p[1] <= b.y + b.h + tol;

const nearRun = (p: P2, pts: P2[], tol: number, closed = false) =>
  pts.some((q, i) => {
    const from = i ? pts[i - 1] : closed ? pts[pts.length - 1] : null;
    return !!from && dist(p, nearestOn(p, from, q)) <= tol;
  });

function inside(p: P2, pts: P2[]): boolean {
  let hit = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i],
      [bx, by] = pts[j];
    if (
      ay > p[1] !== by > p[1] &&
      p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax
    )
      hit = !hit;
  }
  return hit;
}

/** Is p on what is actually drawn (a line, words, a filled shape), within tol? */
export function onMark(
  m: MarkLike,
  p: P2,
  W: number,
  H: number,
  tol: number
): boolean {
  const pts = toPage(m.points, W, H);
  if (m.kind === "note") {
    // the pin keeps its size on screen, so its reach follows tol
    const [x, y] = pts[0];
    return inBox(p, {
      x: x - tol * 1.2,
      y: y - tol * 3.4,
      w: tol * 2.4,
      h: tol * 3.4,
    });
  }
  if (m.kind === "count") return pts.some(q => dist(p, q) <= tol * 1.4);
  const b = markBounds(m, W, H);
  if (!inBox(p, b, tol)) return false;
  if (["text", "highlight", "stamp"].includes(m.kind)) return true;
  const words = textBox(m.kind, pts);
  if (
    words &&
    (inBox(p, words, tol) || nearRun(p, leaderOf(m.kind, pts, W, H), tol))
  )
    return true;
  if (m.kind === "callout") return false;
  const outline =
    m.kind === "rect" || m.kind === "cloud"
      ? corners(b)
      : m.kind === "cloudnote"
        ? corners(bbox(pts.slice(0, 2)))
        : m.kind === "ellipse"
          ? ellipsePoints(b)
          : null;
  const line = outline ?? pts,
    closed = !!outline || m.kind === "polygon" || m.kind === "area";
  return (
    nearRun(p, line, tol, closed) ||
    (closed && !!lookOf(m.kind, "#000000", m.style).fill && inside(p, line))
  );
}

/** The topmost markup drawn under a point; with `loose`, else the smallest one whose box holds it. */
export function markAt<M extends MarkLike>(
  marks: M[],
  p: P2,
  W: number,
  H: number,
  tol: number,
  loose = true
): M | null {
  for (let i = marks.length - 1; i >= 0; i--)
    if (onMark(marks[i], p, W, H, tol)) return marks[i];
  if (!loose) return null;
  let best: M | null = null,
    size = Infinity;
  for (const m of marks) {
    const b = markBounds(m, W, H);
    if (inBox(p, b, tol) && b.w * b.h <= size) {
      best = m;
      size = b.w * b.h;
    }
  }
  return best;
}

/** What a selection box takes: dragged left to right, markups wholly inside it; right to left, all it touches. */
export function marksIn<M extends MarkLike>(
  marks: M[],
  a: P2,
  b: P2,
  W: number,
  H: number
): M[] {
  const box = bbox([a, b]),
    touch = b[0] < a[0];
  return marks.filter(m => {
    const c = markBounds(m, W, H);
    return touch
      ? c.x <= box.x + box.w &&
          c.x + c.w >= box.x &&
          c.y <= box.y + box.h &&
          c.y + c.h >= box.y
      : c.x >= box.x &&
          c.x + c.w <= box.x + box.w &&
          c.y >= box.y &&
          c.y + c.h <= box.y + box.h;
  });
}
