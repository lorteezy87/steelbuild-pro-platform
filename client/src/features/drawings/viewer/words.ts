/** Words on the sheet: text sizes and wrapping, callout boxes and their leaders, stamps. The screen and the PDF share it. */
import { bbox, type Bounds, type P2 } from "./marks";

/** The size of markup words: a fixed share of the sheet, times the markup's own size. */
export const fontSize = (W: number, H: number, size = 1) =>
  Math.max(W, H) * 0.008 * size;

/** About how wide the words are in Helvetica or Arial. */
export function textWidth(s: string, fs: number): number {
  let w = 0;
  for (const c of s)
    w += /[iljtfrI.,:;'|!()[\] ]/.test(c)
      ? 0.32
      : /[mwMW@%]/.test(c)
        ? 0.9
        : /[A-Z&#]/.test(c)
          ? 0.72
          : 0.57;
  return w * fs;
}

export function wrapText(text: string, fs: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (let word of para.split(" ")) {
      const joined = line ? line + " " + word : word;
      if (textWidth(joined, fs) <= width) {
        line = joined;
        continue;
      }
      if (line) out.push(line);
      // a word wider than the box breaks where it must
      while (textWidth(word, fs) > width && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && textWidth(word.slice(0, n), fs) > width) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

export const LINE_HEIGHT = 1.25;
export const TEXT_PAD = 0.4;

/** The words of a callout or cloud note, wrapped to its box, with where each line starts. */
export function boxText(b: Bounds, text: string, fs: number) {
  return wrapText(text, fs, b.w - fs * TEXT_PAD * 2).map((t, i) => ({
    t,
    at: [
      b.x + fs * TEXT_PAD,
      b.y + fs * (TEXT_PAD + 0.95 + i * LINE_HEIGHT),
    ] as P2,
  }));
}

/** The box holding a callout's or cloud note's words, or null for other kinds. */
export const textBox = (kind: string, pts: P2[]): Bounds | null =>
  kind === "callout" && pts.length >= 3
    ? bbox(pts.slice(1, 3))
    : kind === "cloudnote" && pts.length >= 4
      ? bbox(pts.slice(2, 4))
      : null;

/** The points with the words' box made tall enough for them; `exact` also lets it shrink. */
export function fitText(
  kind: string,
  pts: P2[],
  text: string,
  fs: number,
  exact = false
): P2[] {
  const b = textBox(kind, pts);
  if (!b) return pts;
  const n = wrapText(text, fs, b.w - fs * TEXT_PAD * 2).length,
    need = fs * (n * LINE_HEIGHT + TEXT_PAD * 2),
    h = exact ? need : Math.max(b.h, need);
  return [
    ...pts.slice(0, kind === "callout" ? 1 : 2),
    [b.x, b.y],
    [b.x + b.w, b.y + h],
  ];
}

const newBox = (W: number, H: number) => {
  const fs = fontSize(W, H);
  return { fs, w: Math.min(fs * 16, W), h: fs * (LINE_HEIGHT + TEXT_PAD * 2) };
};

/** A new callout: dragged from what it points at to where its words go. */
export function newCallout(tip: P2, at: P2, W: number, H: number): P2[] {
  const { w, h } = newBox(W, H);
  const x = Math.max(0, Math.min(W - w, at[0] >= tip[0] ? at[0] : at[0] - w)),
    y = Math.max(0, Math.min(H - h, at[1] - h / 2));
  return [tip, [x, y], [x + w, y + h]];
}

/** A cloud with its note beside it, on whichever side has room. */
export function newCloudNote(a: P2, b: P2, W: number, H: number): P2[] {
  const c = bbox([a, b]),
    { fs, w, h } = newBox(W, H),
    gap = fs * 2.5,
    right = c.x + c.w + gap + w <= W;
  const x = right ? c.x + c.w + gap : Math.max(0, c.x - gap - w),
    y = Math.max(0, Math.min(H - h, c.y));
  return [
    [c.x, c.y],
    [c.x + c.w, c.y + c.h],
    [x, y],
    [x + w, y + h],
  ];
}

/** Joins a words box to what it is about: out of the nearest side, a short stub, then to the point. */
export function leader(b: Bounds, tip: P2, stub: number): P2[] {
  const cx = b.x + b.w / 2,
    cy = b.y + b.h / 2;
  if (tip[0] < b.x || tip[0] > b.x + b.w) {
    const left = tip[0] < b.x,
      x = left ? b.x : b.x + b.w,
      s = Math.min(stub, Math.abs(tip[0] - x));
    return [[x, cy], [x + (left ? -s : s), cy], tip];
  }
  if (tip[1] < b.y || tip[1] > b.y + b.h) {
    const up = tip[1] < b.y,
      y = up ? b.y : b.y + b.h,
      s = Math.min(stub, Math.abs(tip[1] - y));
    return [[cx, y], [cx, y + (up ? -s : s)], tip];
  }
  return [];
}

/** The leader of a callout or cloud note, from its points. */
export function leaderOf(kind: string, pts: P2[], W: number, H: number): P2[] {
  const b = textBox(kind, pts),
    stub = Math.max(W, H) * 0.008;
  if (!b) return [];
  if (kind === "callout") return leader(b, pts[0], stub);
  const c = bbox(pts.slice(0, 2)),
    clamp = (v: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, v));
  return leader(
    b,
    [
      clamp(b.x + b.w / 2, c.x, c.x + c.w),
      clamp(b.y + b.h / 2, c.y, c.y + c.h),
    ],
    stub
  );
}

/** A stamp's lines: the first large, the rest small, centred in its box. */
export function stampText(b: Bounds, text: string) {
  const [title = "", ...rest] = text.split("\n");
  const fit = (s: string, max: number) =>
    Math.min(max, (b.w * 0.86) / Math.max(0.01, textWidth(s, 1.1)));
  const big = fit(title, b.h * (rest.length ? 0.42 : 0.6)),
    small = Math.min(b.h * 0.2, ...rest.map(s => fit(s, b.h * 0.2)));
  const total = big + rest.length * small * 1.35,
    top = b.y + (b.h - total) / 2,
    cx = b.x + b.w / 2;
  return [
    { t: title, fs: big, bold: true, at: [cx, top + big * 0.85] as P2 },
    ...rest.map((t, i) => ({
      t,
      fs: small,
      bold: false,
      at: [cx, top + big + small * (i * 1.35 + 1.1)] as P2,
    })),
  ];
}
