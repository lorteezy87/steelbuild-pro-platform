// The drawings' geometry, worked out once: the win-rate gauge, the revenue line and the AI dot matrix.
// Units are SVG user units (= dashboard px).

/* ---------------- gauge: a half ring from 9 o'clock to 3 o'clock, 49 ticks inside it ---------------- */

export const GAUGE = { width: 432, height: 300, cx: 216, cy: 250, r: 158, a0: Math.PI * 1.0, a1: Math.PI * 2.0 };
const TICKS = 48; // intervals: 49 ticks; every 6th is big
const TICK_IN = 30; // the ticks' outer end, in from the ring's centre line
const TICK_BIG = 50; // their inner end: big ticks reach further in
const TICK_SMALL = 42;
const TICK_ACCENT_FROM = 0.62; // lit ticks from here up to the rate are white

/** an SVG arc path along the circle (cx, cy, r) from angle a0 to a1, clockwise */
export function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}`;
}

export const GAUGE_ARC = arc(GAUGE.cx, GAUGE.cy, GAUGE.r, GAUGE.a0, GAUGE.a1);

/** Ferro's tick gauge: the ring itself is cut into 57 round-capped radial ticks (a mask over the track and the arc).
 *  The ticks sit at the middle of each 1/57th, so the arc's end at 68.4% falls in a gap, after the 39th tick. */
const RING_TICKS = 57;
const RING_HALF = 8.5; // half a tick's length, before its round caps
export const RING_TICK_WIDTH = 5;
export const GAUGE_RING = Array.from({ length: RING_TICKS }, (_, i) => {
  const { cx, cy, r, a0, a1 } = GAUGE;
  const a = a0 + ((a1 - a0) * (i + 0.5)) / RING_TICKS;
  return {
    x1: cx + (r - RING_HALF) * Math.cos(a),
    y1: cy + (r - RING_HALF) * Math.sin(a),
    x2: cx + (r + RING_HALF) * Math.cos(a),
    y2: cy + (r + RING_HALF) * Math.sin(a),
  };
});

export type TickTone = "lit" | "accent" | "unlit";
export interface Tick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  big: boolean;
  share: number; // where it sits along the ring, 0 – 1
  tone: TickTone;
}

/** the ticks; those up to `rate` are lit (white near the end), the rest dim */
export function gaugeTicks(rate: number): Tick[] {
  const { cx, cy, r, a0, a1 } = GAUGE;
  const ticks: Tick[] = [];
  for (let i = 0; i <= TICKS; i++) {
    const a = a0 + ((a1 - a0) * i) / TICKS;
    const big = i % 6 === 0;
    const r1 = r - TICK_IN;
    const r2 = r - (big ? TICK_BIG : TICK_SMALL);
    const share = i / TICKS;
    const tone: TickTone = share < rate ? (share > TICK_ACCENT_FROM ? "accent" : "lit") : "unlit";
    ticks.push({
      x1: cx + r1 * Math.cos(a),
      y1: cy + r1 * Math.sin(a),
      x2: cx + r2 * Math.cos(a),
      y2: cy + r2 * Math.sin(a),
      big,
      share,
      tone,
    });
  }
  return ticks;
}

/* ---------------- revenue line: six months, a smooth Catmull-Rom curve, 40 – 100 on the y axis ---------------- */

export const CHART = { width: 528, height: 200, min: 40, max: 100 };

export function revenueChart(values: readonly number[]) {
  const W = CHART.width;
  const H = CHART.height;
  const last = values.length - 1;
  const x = (i: number) => i * (W / last);
  const y = (v: number) => H - ((v - CHART.min) / (CHART.max - CHART.min)) * H;
  const pts = values.map((v, i) => [x(i), y(v)]);
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < last; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(last, i + 2)];
    d += `C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
  }
  const grid = [0, 1, 2, 3].map((i) => (i * H) / 3);
  return { line: d, area: `${d}L${W} ${H}L0 ${H}Z`, end: pts[last], grid, labelX: values.map((_, i) => x(i)) };
}

/* ---------------- AI dot matrix: 22 × 6 dots, 14 px apart; a hot cluster glows white ---------------- */

export const MATRIX = { cols: 22, rows: 6, step: 14, x0: 12, y0: 10, hotI: 14, hotJ: 2.6, hotR: 2.6 };

export interface Dot {
  i: number;
  j: number;
  cx: number;
  cy: number;
  hot: boolean;
  light: boolean; // hot dots right of the cluster's centre are lighter
}

export const MATRIX_DOTS: Dot[] = (() => {
  const dots: Dot[] = [];
  for (let i = 0; i < MATRIX.cols; i++)
    for (let j = 0; j < MATRIX.rows; j++) {
      const hot = Math.hypot(i - MATRIX.hotI, j - MATRIX.hotJ) < MATRIX.hotR;
      dots.push({ i, j, cx: MATRIX.x0 + i * MATRIX.step, cy: MATRIX.y0 + j * MATRIX.step, hot, light: hot && i > MATRIX.hotI });
    }
  return dots;
})();
