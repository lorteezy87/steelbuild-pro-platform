import { useLayoutEffect, useRef } from "react";
import { observeVisible, onFrame, reducedMotion } from "../../lib/clock";
import { BASE_HEIGHT, CORE_WIDTH, LAYERS, LIGHT_CYCLE, REACH, RING_OUTSET, createRing, lightMap } from "./light";
import s from "./GlowButton.module.css";

/** the reduced-motion still: the white flare on the ring's right, 1.2 s into a turn */
const STILL_PHASE = 1.2 / LIGHT_CYCLE;

/** a four-pointed star with curved sides, centred on (cx, cy) */
function star(cx: number, cy: number, rx: number, ry: number) {
  const k = 0.22; // how far the sides bow in: 0 is a cross, 0.5 a diamond
  return (
    `M${cx} ${cy - ry}Q${cx + rx * k} ${cy - ry * k} ${cx + rx} ${cy}Q${cx + rx * k} ${cy + ry * k} ${cx} ${cy + ry}` +
    `Q${cx - rx * k} ${cy + ry * k} ${cx - rx} ${cy}Q${cx - rx * k} ${cy - ry * k} ${cx} ${cy - ry}Z`
  );
}

export type GlowSize = "sm" | "md" | "lg";

// The AI glow button: a raised dark key with a white sparkle, with white light running round its border once every
// 5 seconds. Back to front: the two wide light layers, the button's fill, the two sharp light layers, then the real
// link with its sparkle and label. The light is drawn only while the button is on screen. `offset` (0–1) starts this
// button's light part-way round, so two buttons on one screen don't flare together.
export function GlowButton({
  label,
  href,
  size = "md",
  offset = 0,
}: {
  label: string;
  href: string;
  size?: GlowSize;
  offset?: number;
}) {
  const wrap = useRef<HTMLSpanElement>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let gone = false;
    let cleanup: (() => void)[] = [];

    void lightMap().then((map) => {
      if (gone) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const sharpCanvas = document.createElement("canvas");
      const sharp = sharpCanvas.getContext("2d");
      const layers = canvases.current.map((c) => c?.getContext("2d") ?? null);
      if (!sharp || layers.some((g) => !g)) return;

      let paint: ((ctx: CanvasRenderingContext2D, phase: number) => void) | null = null;
      let reach = 0;

      // size everything from the button's box; again whenever it changes
      const layout = () => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const k = h / BASE_HEIGHT;
        reach = Math.ceil(REACH * k);
        const cw = w + 2 * reach;
        const ch = h + 2 * reach;
        for (const c of [sharpCanvas, ...canvases.current]) {
          if (!c) continue;
          c.width = Math.round(cw * dpr);
          c.height = Math.round(ch * dpr);
        }
        canvases.current.forEach((c, i) => {
          if (!c) return;
          const l = LAYERS[i];
          c.style.left = c.style.top = `${-reach}px`;
          c.style.width = `${cw}px`;
          c.style.height = `${ch}px`;
          c.style.filter = l.blur ? `blur(${(l.blur * k).toFixed(2)}px)` : "none";
          c.style.translate = l.rise ? `0 ${(-l.rise * k).toFixed(2)}px` : "";
        });
        const radius = parseFloat(getComputedStyle(el).getPropertyValue("--glow-radius")) || h * 0.27;
        const o = RING_OUTSET * k;
        paint = createRing(
          map,
          { x: reach - o, y: reach - o, w: w + 2 * o, h: h + 2 * o, r: radius + o },
          CORE_WIDTH * k,
        );
      };

      const draw = (phase: number) => {
        if (!paint) return;
        sharp.setTransform(1, 0, 0, 1, 0, 0);
        sharp.clearRect(0, 0, sharpCanvas.width, sharpCanvas.height);
        sharp.setTransform(dpr, 0, 0, dpr, 0, 0);
        paint(sharp, phase);
        for (const g of layers) {
          if (!g) continue;
          g.clearRect(0, 0, g.canvas.width, g.canvas.height);
          g.drawImage(sharpCanvas, 0, 0);
        }
      };

      layout();
      const still = reducedMotion();
      if (still) draw(STILL_PHASE);
      el.dataset.lit = "";

      const ro = new ResizeObserver(() => {
        layout();
        if (still) draw(STILL_PHASE);
      });
      ro.observe(el);
      cleanup.push(() => ro.disconnect());

      if (!still) {
        let stopFrames: (() => void) | null = null;
        cleanup.push(
          observeVisible(el, (visible) => {
            if (visible && !stopFrames) {
              stopFrames = onFrame((now) => draw((now / 1000 / LIGHT_CYCLE + offset) % 1));
            } else if (!visible && stopFrames) {
              stopFrames();
              stopFrames = null;
            }
          }),
        );
        cleanup.push(() => stopFrames?.());
      }
    });

    return () => {
      gone = true;
      cleanup.forEach((f) => f());
      cleanup = [];
    };
  }, [offset]);

  const layer = (i: number) => (
    <canvas
      ref={(c) => {
        canvases.current[i] = c;
      }}
      className={s.light}
      style={{ opacity: LAYERS[i].alpha }}
      aria-hidden="true"
    />
  );

  return (
    <span ref={wrap} className={`${s.wrap} ${s[size]}`}>
      {layer(0)}
      {layer(1)}
      <span className={s.fill} aria-hidden="true" />
      {layer(2)}
      {layer(3)}
      <a className={s.button} href={href}>
        <svg className={s.spark} viewBox="0 0 40 40" aria-hidden="true">
          <path d={star(17, 23, 13, 13.2)} className={s.sparkBig} />
          <path d={star(29.4, 10.4, 5.5, 5.8)} className={s.sparkSmall} />
        </svg>
        <span>{label}</span>
      </a>
    </span>
  );
}
