// The light round the AI glow button's border, from the ai-glow-button template. The light map
// (public/assets/light-map.png) holds the original film's light: one column per point along the ring (720, clockwise
// from where the top edge leaves the top-left corner), one row per 1/30 s of one turn (150 rows = 5 s). Each frame
// reads the two rows round the light's phase, blends them, and strokes the ring's centre line in 720 short pieces of
// those colours. That sharp ring is copied into four canvases that CSS blurs and screens over the page (LAYERS).
//
// The original button is 99.2 px tall; here every length scales with the button's height (k = height / 99.2).

/** one turn of the light, seconds */
export const LIGHT_CYCLE = 5;
/** the original button's height: the light's widths and blurs below are for this height */
export const BASE_HEIGHT = 99.2;
/** the light map's colour becomes SteelBuild gold light: its brightness, lifted a little, times this tint (a lighter
 *  gold than --champagne, so the brightest part of the flare stays close to white once it is screened over black) */
const LIGHT_GAIN = 1.2;
const TINT = [255, 222, 160] as const;
/** the sharp core stroke */
export const CORE_WIDTH = 5.5;
/** the ring's centre line sits this far outside the button's edge */
export const RING_OUTSET = 1.3;
/** how far the light canvases reach past the button: the widest blur fades out by about 72 px */
export const REACH = 80;
/** the four layers: blur, opacity, and how far each is raised (the wide glow leans upwards) */
export const LAYERS = [
  { blur: 24, alpha: 0.93, rise: 6, over: false },
  { blur: 9, alpha: 0.91, rise: 0, over: false },
  { blur: 2, alpha: 0.98, rise: 0, over: true },
  { blur: 0, alpha: 0.29, rise: 0, over: true },
] as const;

export type LightMap = { cols: number; rows: number; data: Uint8ClampedArray };

let mapPromise: Promise<LightMap> | null = null;

/** fetch and decode the light map, once for the whole page */
export function lightMap(): Promise<LightMap> {
  mapPromise ??= (async () => {
    const res = await fetch(`${import.meta.env.BASE_URL}assets/light-map.png`);
    if (!res.ok) throw new Error(`glow button: light map ${res.status}`);
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("glow button: no 2D canvas");
    g.drawImage(bmp, 0, 0);
    bmp.close();
    return { cols: c.width, rows: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
  })();
  return mapPromise;
}

export type Ring = { x: number; y: number; w: number; h: number; r: number };

/** The point at u (0–1, wrapping) along a rounded rectangle's outline, by length, clockwise from the top-left corner. */
export function ringPoint({ x, y, w, h, r }: Ring, u: number): [number, number] {
  const a = w - 2 * r,
    b = h - 2 * r,
    q = (Math.PI * r) / 2;
  let d = (((u % 1) + 1) % 1) * (2 * a + 2 * b + 4 * q);
  const parts = [a, q, b, q, a, q, b, q];
  for (let k = 0; k < 8; k++) {
    if (d <= parts[k]) {
      if (k === 0) return [x + r + d, y];
      if (k === 2) return [x + w, y + r + d];
      if (k === 4) return [x + w - r - d, y + h];
      if (k === 6) return [x, y + h - r - d];
      const j = (k - 1) / 2;
      const cx = j < 2 ? x + w - r : x + r,
        cy = j === 0 || j === 3 ? y + r : y + h - r,
        ang = -Math.PI / 2 + (j * Math.PI) / 2 + d / r;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    }
    d -= parts[k];
  }
  return [x + r, y];
}

/** Returns a painter that strokes the ring at a light phase (0–1) onto ctx, in ctx's current transform. */
export function createRing(map: LightMap, ring: Ring, coreWidth: number) {
  const n = map.cols;
  // each piece runs 1.5 steps, centred on its point, so neighbours overlap and no seam shows on the curves
  const ends = Array.from({ length: n }, (_, i) => [ringPoint(ring, (i - 0.75) / n), ringPoint(ring, (i + 0.75) / n)]);
  const d = map.data;

  return (ctx: CanvasRenderingContext2D, phase: number) => {
    const f = phase * map.rows,
      r0 = Math.floor(f) % map.rows,
      r1 = (r0 + 1) % map.rows,
      k = f - Math.floor(f);
    ctx.lineWidth = coreWidth;
    ctx.lineCap = "butt";
    for (let i = 0; i < n; i++) {
      const a = (r0 * n + i) * 4,
        b = (r1 * n + i) * 4;
      const r = d[a] + (d[b] - d[a]) * k,
        g = d[a + 1] + (d[b + 1] - d[a + 1]) * k,
        bl = d[a + 2] + (d[b + 2] - d[a + 2]) * k;
      const [p, q] = ends[i];
      const l = Math.min(255, Math.max(r, g, bl) * LIGHT_GAIN) / 255;
      ctx.strokeStyle = `rgb(${(l * TINT[0]).toFixed(1)} ${(l * TINT[1]).toFixed(1)} ${(l * TINT[2]).toFixed(1)})`;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
      ctx.stroke();
    }
  };
}
