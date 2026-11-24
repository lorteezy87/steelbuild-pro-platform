import * as THREE from "three";
import type { Model } from "../space";
import type { ViewerProps } from "./types";

export type LabelMode = NonNullable<ViewerProps["labels"]>;
export const MAX_VISIBLE_LABELS = 200;
export type LabelCandidate = {
  x: number;
  y: number;
  depth: number;
  width: number;
  height: number;
  selected: boolean;
  inView: boolean;
};

/** Caller-owned scratch/output buffers. No DOM, input mutation or allocations during layout. */
export class LabelLayout {
  readonly order: number[] = [];
  readonly accepted: Int32Array;
  readonly left: Float32Array;
  readonly top: Float32Array;
  grid = new Uint32Array(0);
  readonly words: number;
  readonly mask: Uint32Array;
  columns = 0;
  rows = 0;
  items: readonly LabelCandidate[] = [];
  readonly compare = (a: number, b: number) =>
    Number(this.items[b].selected) - Number(this.items[a].selected) ||
    this.items[a].depth - this.items[b].depth ||
    a - b;
  constructor(readonly cap = MAX_VISIBLE_LABELS) {
    this.accepted = new Int32Array(cap);
    this.left = new Float32Array(cap);
    this.top = new Float32Array(cap);
    this.words = Math.ceil(cap / 32);
    this.mask = new Uint32Array(this.words);
  }
  resetGrid(width: number, height: number) {
    const columns = Math.max(1, Math.ceil(width / 64)),
      rows = Math.max(1, Math.ceil(height / 64));
    if (columns !== this.columns || rows !== this.rows) {
      this.columns = columns;
      this.rows = rows;
      this.grid = new Uint32Array(columns * rows * this.words);
    } else this.grid.fill(0);
  }
}

/** Greedy selected-first, then near-first non-overlap. Returns count in scratch.accepted/left/top. */
export function declutterLabels(
  candidates: readonly LabelCandidate[],
  width: number,
  height: number,
  scratch: LabelLayout
): number {
  scratch.items = candidates;
  if (
    !(width > 0 && height > 0) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !scratch.cap
  )
    return 0;
  scratch.resetGrid(width, height);
  const order = scratch.order;
  let ordered = 0;
  for (let i = 0; i < candidates.length; i++) {
    const q = candidates[i];
    if (
      q.inView &&
      q.depth > 0 &&
      Number.isFinite(q.depth) &&
      Number.isFinite(q.x) &&
      Number.isFinite(q.y) &&
      q.x >= 0 &&
      q.x <= width &&
      q.y >= 0 &&
      q.y <= height &&
      q.width > 0 &&
      q.height > 0
    )
      order[ordered++] = i;
  }
  order.length = ordered;
  order.sort(scratch.compare);
  let count = 0;
  for (let i = 0; i < order.length && count < scratch.cap; i++) {
    const index = order[i],
      q = candidates[index];
    // Prefer directly above the anchor, then below, then the two sides. No leader far from its piece.
    for (let placement = 0; placement < 4; placement++) {
      const left =
        placement === 2
          ? q.x + 6
          : placement === 3
            ? q.x - q.width - 6
            : q.x - q.width / 2;
      const top =
        placement === 0
          ? q.y - q.height - 6
          : placement === 1
            ? q.y + 6
            : q.y - q.height / 2;
      if (
        left < 2 ||
        top < 2 ||
        left + q.width > width - 2 ||
        top + q.height > height - 2
      )
        continue;
      // Each 64px cell holds a bitset of accepted boxes. Query only nearby rectangles,
      // expanded by the 3px separation halo; exact rectangle tests preserve pure greedy results.
      const xmin = Math.max(0, Math.floor((left - 3) / 64)),
        xmax = Math.min(
          scratch.columns - 1,
          Math.floor((left + q.width + 3) / 64)
        );
      const ymin = Math.max(0, Math.floor((top - 3) / 64)),
        ymax = Math.min(
          scratch.rows - 1,
          Math.floor((top + q.height + 3) / 64)
        );
      scratch.mask.fill(0);
      const words = Math.ceil(count / 32);
      for (let y = ymin; y <= ymax; y++)
        for (let x = xmin; x <= xmax; x++) {
          const base = (y * scratch.columns + x) * scratch.words;
          for (let word = 0; word < words; word++)
            scratch.mask[word] |= scratch.grid[base + word];
        }
      let overlaps = false;
      for (let word = 0; word < words && !overlaps; word++) {
        let bits = scratch.mask[word];
        while (bits) {
          const bit = bits & -bits,
            j = word * 32 + 31 - Math.clz32(bit);
          const previous = candidates[scratch.accepted[j]],
            x = scratch.left[j],
            y = scratch.top[j];
          if (
            top < y + previous.height + 3 &&
            top + q.height + 3 > y &&
            left < x + previous.width + 3 &&
            left + q.width + 3 > x
          ) {
            overlaps = true;
            break;
          }
          bits = (bits & ~bit) >>> 0;
        }
      }
      if (overlaps) continue;
      scratch.accepted[count] = index;
      scratch.left[count] = left;
      scratch.top[count] = top;
      const word = count >>> 5,
        bit = 1 << (count & 31);
      for (
        let y = Math.floor(top / 64);
        y <= Math.min(scratch.rows - 1, Math.floor((top + q.height) / 64));
        y++
      )
        for (
          let x = Math.floor(left / 64);
          x <= Math.min(scratch.columns - 1, Math.floor((left + q.width) / 64));
          x++
        )
          scratch.grid[(y * scratch.columns + x) * scratch.words + word] |= bit;
      count++;
      break;
    }
  }
  return count;
}

export function pieceLabel(
  mark: string,
  size: string,
  mode: LabelMode
): string {
  if (mode === "off") return "";
  return mark
    ? mode === "marks+size" && size
      ? `${mark} · ${size}`
      : mark
    : size || "Unknown section";
}

type Anchor = LabelCandidate & {
  key: string;
  mark: string;
  size: string;
  text: string;
  worldX: number;
  worldY: number;
  worldZ: number;
};

/** One scene-local HTML pool, attached to the viewer box (never document.body). No independent rAF. */
export class PieceLabels {
  private mode: LabelMode = "off";
  private anchors: Anchor[] = [];
  private pool: HTMLSpanElement[] = [];
  private visible = 0;
  private layout = new LabelLayout();
  private projection = new THREE.Matrix4();
  private viewPoint = new THREE.Vector3();
  private clipPoint = new THREE.Vector3();

  constructor(
    private host: HTMLDivElement,
    private model: Model,
    private placed: ReadonlyMap<string, THREE.Box3>
  ) {}

  setMode(mode: LabelMode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === "off") {
      this.host.replaceChildren(); // Detach, but retain the pool for the next toggle.
      for (const node of this.pool) node.hidden = true;
      this.visible = 0;
      return;
    }
    if (!this.anchors.length) {
      for (const q of this.model.pieces) {
        if (!this.placed.has(q.key)) continue;
        // Illustrative stair parts (treads, rails, landings) carry neither a mark nor a size: nothing to label.
        if (!q.mark && !q.size && q.key.startsWith("stair:")) continue;
        this.add(
          q.key,
          q.mark,
          q.size,
          (q.p0[0] + q.p1[0]) / 2,
          (q.p0[1] + q.p1[1]) / 2,
          (q.z + (q.endZ ?? q.z)) / 2
        );
      }
      for (const q of this.model.cols) {
        if (this.placed.has(q.key))
          this.add(q.key, q.mark, q.size, q.xy[0], q.xy[1], q.z1);
      }
    }
    // Text measurement occurs only on mode/model changes, never in rendered frames.
    const context = document.createElement("canvas").getContext("2d");
    if (context)
      context.font = `10px ${getComputedStyle(this.host).fontFamily}`;
    for (const q of this.anchors) {
      q.text = pieceLabel(q.mark, q.size, mode);
      q.width = Math.min(
        260,
        Math.ceil(
          context ? context.measureText(q.text).width : q.text.length * 6.2
        ) + 14
      );
    }
    const count = Math.min(MAX_VISIBLE_LABELS, this.anchors.length);
    while (this.pool.length < count) {
      const node = document.createElement("span");
      node.className = "sbp-piece-label";
      node.hidden = true;
      this.pool.push(node);
    }
    this.host.append(...this.pool);
  }
  private add(
    key: string,
    mark: string,
    size: string,
    worldX: number,
    worldY: number,
    worldZ: number
  ) {
    this.anchors.push({
      key,
      mark,
      size,
      worldX,
      worldY,
      worldZ,
      text: "",
      x: 0,
      y: 0,
      depth: 0,
      width: 1,
      height: 20,
      selected: false,
      inView: false,
    });
  }
  setSelected(keys: readonly string[]) {
    if (this.mode === "off") return;
    const selected = new Set(keys);
    for (const q of this.anchors) q.selected = selected.has(q.key);
  }
  update(camera: THREE.Camera, width: number, height: number) {
    if (this.mode === "off") return;
    // renderer.render has already updated camera matrices. Reuse all projection/layout scratch.
    this.projection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    );
    for (const q of this.anchors) {
      this.viewPoint
        .set(q.worldX, q.worldY, q.worldZ)
        .applyMatrix4(camera.matrixWorldInverse);
      this.clipPoint
        .set(q.worldX, q.worldY, q.worldZ)
        .applyMatrix4(this.projection);
      // Squared camera distance gives the same near-first order without 2,000 square roots.
      q.depth = this.viewPoint.z < 0 ? this.viewPoint.lengthSq() : -1;
      q.inView =
        q.depth > 0 &&
        this.clipPoint.z >= -1 &&
        this.clipPoint.z <= 1 &&
        Math.abs(this.clipPoint.x) <= 1 &&
        Math.abs(this.clipPoint.y) <= 1;
      q.x = ((this.clipPoint.x + 1) * width) / 2;
      q.y = ((1 - this.clipPoint.y) * height) / 2;
    }
    const count = declutterLabels(this.anchors, width, height, this.layout);
    for (let i = 0; i < count; i++) {
      const q = this.anchors[this.layout.accepted[i]],
        node = this.pool[i];
      if (node.textContent !== q.text) {
        node.textContent = q.text;
        node.style.width = `${q.width}px`;
      }
      if (node.dataset.key !== q.key) {
        node.dataset.key = q.key;
        node.classList.toggle("sbp-piece-label-unmarked", !q.mark);
      }
      if (node.classList.contains("sbp-piece-label-selected") !== q.selected)
        node.classList.toggle("sbp-piece-label-selected", q.selected);
      node.style.transform = `translate(${this.layout.left[i]}px, ${this.layout.top[i]}px)`;
      node.hidden = false;
    }
    for (let i = count; i < this.visible; i++) this.pool[i].hidden = true;
    this.visible = count;
  }
  dispose() {
    this.host.replaceChildren();
    this.pool.length = 0;
    this.anchors.length = 0;
  }
}
