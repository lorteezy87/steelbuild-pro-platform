import { useLayoutEffect, useRef } from "react";
import { observeVisible, onFrame, reducedMotion } from "../lib/clock";
import s from "./Beam.module.css";

// The beam: a soft white light falling from the top edge, breathing over an 8-second cycle, a pool of light where it
// lands, four soft vertical light streaks like Ferro's, and specks drifting down through it (brighter near the beam). It fills its
// parent and draws only while on screen; with reduced motion it draws one still. `x` is the beam's place across the
// box (0–1), `land` where its pool of light sits down the box (0–1).

const CYCLE = 8; // seconds: one breath, and the slowest specks' fall
const TAU = Math.PI * 2;
const SPECKS_PER_MPX = 90; // specks per million px of box
/** Ferro's four light streaks: place across the box (0–1), half-width in px at the original's 1268 px box, strength */
const STREAKS = [
  [0.39, 90, 0.07],
  [0.57, 60, 0.05],
  [0.75, 105, 0.065],
  [0.9, 70, 0.05],
] as const;

type Speck = { x: number; y: number; s: number; k: number; a: number };

/** a small seeded random, so the specks fall the same way on every load */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function Beam({ x = 0.5, land = 0.8, strength = 1 }: { x?: number; land?: number; strength?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let W = 0,
      H = 0,
      specks: Speck[] = [];

    const size = () => {
      W = canvas.offsetWidth;
      H = canvas.offsetHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const r = rng(8);
      const n = Math.round((W * H * SPECKS_PER_MPX) / 1e6);
      specks = Array.from({ length: n }, () => ({
        x: r() * W,
        y: r() * H,
        s: 0.5 + r() * 1.6,
        k: 1 + ((r() * 2) | 0),
        a: 0.2 + r() * 0.6,
      }));
    };

    const rad = (cx: number, cy: number, r: number, sy: number, stops: [number, string][]) => {
      g.save();
      g.translate(cx, cy);
      g.scale(1, sy);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, r);
      stops.forEach(([o, c]) => gr.addColorStop(o, c));
      g.fillStyle = gr;
      g.beginPath();
      g.arc(0, 0, r, 0, TAU);
      g.fill();
      g.restore();
    };

    const draw = (t: number) => {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const bx = W * x;
      const p = (t / CYCLE) * TAU;
      const br = 1 + 0.06 * Math.sin(p);
      // the beam's size follows the box's width, as in the original's 1268 px screen
      const u = Math.min(1.4, Math.max(0.55, W / 1268));
      const a = strength;
      rad(bx, -60 * u, 760 * u, 1, [
        [0, `rgba(255,255,255,${0.2 * br * a})`],
        [0.35, `rgba(255,255,255,${0.06 * a})`],
        [1, "rgba(255,255,255,0)"],
      ]);
      g.save();
      g.globalCompositeOperation = "lighter";
      STREAKS.forEach(([sx, hw, k], i) => {
        const cx = W * sx;
        const sw = (hw * u) / 100; // the gradient is 100 px wide, stretched to the streak's half-width
        g.save();
        g.translate(cx, H * 0.38);
        g.scale(sw, 1);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, 100);
        const e = k * a * (1 + 0.12 * Math.sin(p + i * 1.7));
        gr.addColorStop(0, `rgba(255,255,255,${e})`);
        gr.addColorStop(0.55, `rgba(255,255,255,${e * 0.35})`);
        gr.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = gr;
        g.scale(1, (H * 0.9) / 100);
        g.beginPath();
        g.arc(0, 0, 100, 0, TAU);
        g.fill();
        g.restore();
      });
      rad(bx, 40 * u, 150 * br * u, 4.2, [
        [0, `rgba(255,255,255,${0.16 * a})`],
        [0.4, `rgba(255,255,255,${0.06 * a})`],
        [1, "rgba(255,255,255,0)"],
      ]);
      rad(bx, 0, 46 * u, 7, [
        [0, `rgba(255,255,255,${0.3 * a})`],
        [0.5, `rgba(255,255,255,${0.08 * a})`],
        [1, "rgba(255,255,255,0)"],
      ]);
      rad(bx - 40 * u, H * land, 620 * u, 0.22, [
        [0, `rgba(255,255,255,${0.07 * br * a})`],
        [1, "rgba(255,255,255,0)"],
      ]);
      g.restore();
      const fall = Math.min(H, 1068); // the specks fall at the original's speed, whatever the box's height
      for (const q of specks) {
        const y = (((q.y + (q.k * fall * t) / CYCLE) % H) + H) % H;
        const d = Math.abs(q.x - bx) / (600 * u);
        g.fillStyle = `rgba(255,255,255,${q.a * (0.4 + 0.6 * Math.max(0, 1 - d)) * (0.5 + 0.5 * Math.sin(p * 2 + q.x))})`;
        g.beginPath();
        g.arc(q.x, y, q.s, 0, TAU);
        g.fill();
      }
    };

    size();
    const still = reducedMotion();
    let t = 0;
    let prev = 0;
    draw(t);
    const ro = new ResizeObserver(() => {
      size();
      draw(t);
    });
    ro.observe(canvas);
    if (still) return () => ro.disconnect();

    let stop: (() => void) | null = null;
    const unobserve = observeVisible(canvas, (visible) => {
      if (visible && !stop) {
        prev = performance.now();
        stop = onFrame((now) => {
          t += Math.max(0, now - prev) / 1000;
          prev = now;
          draw(t);
        });
      } else if (!visible && stop) {
        stop();
        stop = null;
      }
    });
    return () => {
      ro.disconnect();
      unobserve();
      stop?.();
    };
  }, [x, land, strength]);

  return <canvas ref={ref} className={s.beam} aria-hidden="true" />;
}
