// The 19-second fly-through: every motion number, as pure functions of the loop time t (seconds, 0 ≤ t < 19).
// The arithmetic is written in the original's order, so every frame comes out the same.

export const LOOP = 19;
/** the still drawn with prefers-reduced-motion: the camera level, every number and bar filled in */
export const REDUCED_MOTION_T = 16;

export interface Moment {
  tt: number; // seconds since the clock started
  t: number; // loop time
}

export const loopTime = (tt: number) => ((tt % LOOP) + LOOP) % LOOP;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** cubic ease-in-out */
export const eio = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
/** 0 → 1, eased, between a and b seconds */
export const seg = (t: number, a: number, b: number) => eio(clamp((t - a) / (b - a)));

/* ---------------- camera ---------------- */

// Each key: [t, fx, fy, rx, ry, rz, scale, dof]. At time t the camera looks at the layout point (fx, fy) (px of the
// 1920 × 1080 dashboard), tilted rx / ry / rz degrees, zoomed `scale`, with the depth of field on (1) or off (0).
// Between two keys every value eases in-out; after the last key the camera holds.
type Key = readonly [number, number, number, number, number, number, number, number];
export const CAMERA_KEYS: readonly Key[] = [
  [0, 640, 372, 20, -16, -11, 3.0, 1], // 1 · Deal Win Rate gauge
  [2.6, 660, 380, 17, -13, -8, 2.65, 1],
  [3.3, 1000, 290, 14, 20, 8, 2.8, 1], // 2 · KPI card
  [5.1, 1010, 300, 12, 17, 6, 2.5, 1],
  [5.9, 250, 420, 40, 0, -24, 1.8, 1], // 3 · sidebar
  [7.6, 262, 500, 36, 2, -21, 1.65, 1],
  [8.4, 610, 700, 24, -18, -14, 2.5, 1], // 4 · AI Insights
  [10.0, 640, 720, 21, -15, -11, 2.25, 1],
  [10.8, 330, 92, 24, 0, -26, 2.7, 1], // 5 · top bar
  [12.3, 640, 92, 22, 0, -23, 2.45, 1],
  [13.9, 960, 540, 0, 0, 0, 1, 0], // 6 · level, the whole dashboard
  [19, 960, 540, 0, 0, 0, 1, 0],
];

export interface Camera {
  fx: number;
  fy: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  dof: number;
}

export function camera(t: number): Camera {
  let k: readonly number[] = CAMERA_KEYS[CAMERA_KEYS.length - 1];
  for (let i = 0; i < CAMERA_KEYS.length - 1; i++) {
    const a = CAMERA_KEYS[i];
    const b = CAMERA_KEYS[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const u = eio((t - a[0]) / (b[0] - a[0]));
      k = a.map((v, j) => lerp(v, b[j], u));
      break;
    }
  }
  return { fx: k[1], fy: k[2], rx: k[3], ry: k[4], rz: k[5], scale: k[6], dof: k[7] };
}

/** the plane's transform: the focus point goes to the stage's centre (cx, cy), then the tilt and zoom apply there */
export const planeTransform = (c: Camera, cx: number, cy: number) =>
  `translate(${cx}px,${cy}px) rotateZ(${c.rz}deg) rotateX(${c.rx}deg) rotateY(${c.ry}deg) scale(${c.scale}) translate(${-c.fx}px,${-c.fy}px)`;

/** Depth of field: the blurred copy is masked away around the focus point. The sharp zone shrinks as the camera
 *  zooms in: radius 1400 px at scale 1, 240 px from scale 2.6; clear inside 0.55 × radius, fully blurred past 1.35 ×. */
export function focusMask(c: Camera) {
  const r = lerp(1400, 240, clamp((c.scale - 1) / 1.6));
  return `radial-gradient(circle at ${c.fx}px ${c.fy}px,transparent ${r * 0.55}px,#000 ${r * 1.35}px)`;
}

/** the vignette is half strength with the camera level, full while the depth of field is on */
export const vignetteOpacity = (c: Camera) => 0.5 + 0.5 * c.dof;

/* ---------------- 1 · Deal Win Rate ---------------- */

/** the arc fills and the number counts up, 0.3 – 2.4 s */
export const gaugeFill = (t: number) => eio(clamp((t - 0.3) / 2.1));
/** a tick is lit once the arc has passed it; ticks past the rate are always dim (their colour) */
export const tickLit = (share: number, rate: number, g: number) => share <= rate * g + 0.001 || share > rate;
export const TICK_DIM = 0.15; // the opacity of a tick the arc hasn't reached yet

/* ---------------- 2 · KPI card ---------------- */

/** touchpoints, pipeline health and first reply count up, 3.0 – 4.6 s */
export const kpiCount = (t: number) => eio(clamp((t - 3.0) / 1.6));

/* ---------------- 3 · sidebar ---------------- */

/** the revenue target bar fills, 5.6 – 7.2 s */
export const targetFill = (t: number) => eio(clamp((t - 5.6) / 1.6));

/** The active pill's position in nav rows: Overview (0) → Deals (1) at 6.0 – 6.5 s → Contacts (2) at 6.9 – 7.4 s,
 *  back to Overview at 12.7 – 13.5 s. */
export const navPosition = (t: number) => seg(t, 6.0, 6.5) + seg(t, 6.9, 7.4) - 2 * seg(t, 12.7, 13.5);

/** how much a nav row is under the pill (0 – 1): its text darkens from idle to ink, and turns 400 past half */
export const navCover = (pillTop: number, rowTop: number, rowStep: number) =>
  clamp(1 - Math.abs(pillTop - rowTop) / rowStep);

/* ---------------- 4 · AI Insights ---------------- */

/** word i resolves from blur: 0.4 s each, 0.06 s apart, from 8.05 s */
export function word(t: number, i: number) {
  const v = eio(clamp((t - 8.05 - i * 0.06) / 0.4));
  return { opacity: 0.08 + 0.92 * v, blur: (1 - v) * 6, rise: (1 - v) * 6 };
}

/** "Analyzing 1,284 deals" (pulsing) until 9.6 s, then "Updated just now" */
export const analyzing = (t: number) => t < 9.6;
export const statusOpacity = (t: number) => (analyzing(t) ? 0.55 + 0.45 * Math.sin(t * 9) : 1);

/** the dot matrix's pulse: in over 7.9 – 8.5 s, out over 10.4 – 11.2 s */
export const matrixPulse = (t: number) => clamp((t - 7.9) / 0.6) * (1 - clamp((t - 10.4) / 0.8));

/** a dot's radius: a wave runs across the matrix; hot dots swell 18%, the rest grow a little at the wave's crest */
export function dotRadius(t: number, i: number, j: number, hot: boolean, pulse: number) {
  const wave = 0.5 + 0.5 * Math.sin(t * 4.2 - i * 0.42 - j * 0.3);
  return hot ? 3.4 * (1 + 0.18 * pulse * wave) : 1.4 + 1.3 * pulse * Math.pow(wave, 6);
}

/* ---------------- 5 · top bar ---------------- */

/** the clock rolls over at 11.25 s, blurring and dimming over ±0.25 s */
export function clockRoll(t: number) {
  const cd = Math.max(0, 1 - Math.abs(t - 11.25) / 0.25);
  return { next: t > 11.25, blur: cd * 8, opacity: 1 - cd * 0.7 };
}

/** Focus mode switches on, 11.7 – 12.15 s: the fill fades in, the pill swells 6% and settles, the label turns ink */
export function focusMode(t: number) {
  const f = seg(t, 11.7, 12.15);
  return { fill: f, on: f > 0.5, scale: 1 + 0.06 * Math.sin(Math.PI * f) };
}

/** the presence dot's ping: a ring grows 0 → 10 px and fades, every 1.4 s */
export const presencePing = (t: number) => ((((t - 10.6) % 1.4) + 1.4) % 1.4) / 1.4;
export const PING_REACH = 10;

/* ---------------- 6 · level view ---------------- */

/** the revenue line draws in (its clip widens), 13.4 – 15.2 s */
export const chartReveal = (t: number) => eio(clamp((t - 13.4) / 1.8));
/** the channel bars fill and the email share counts up, 13.6 – 15.0 s */
export const barsFill = (t: number) => eio(clamp((t - 13.6) / 1.4));
