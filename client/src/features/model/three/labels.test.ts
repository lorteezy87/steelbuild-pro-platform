import { describe, expect, it } from "vitest";
import {
  declutterLabels,
  LabelLayout,
  MAX_VISIBLE_LABELS,
  pieceLabel,
  type LabelCandidate,
} from "./labels";

const candidate = (extra: Partial<LabelCandidate> = {}): LabelCandidate => ({
  x: 100,
  y: 100,
  width: 80,
  height: 20,
  depth: 10,
  selected: false,
  inView: true,
  ...extra,
});
const run = (items: LabelCandidate[], width = 500, height = 400, cap = 200) => {
  const scratch = new LabelLayout(cap),
    count = declutterLabels(items, width, height, scratch);
  return {
    scratch,
    count,
    accepted: Array.from(scratch.accepted.slice(0, count)),
  };
};
describe("O73 pure screen-space label decluttering", () => {
  it("prioritizes selected pieces over nearer unselected pieces, then sorts near-to-far with stable ties", () => {
    const items = [
      candidate({ depth: 1 }),
      candidate({ selected: true, depth: 100 }),
      candidate({ x: 350, depth: 3 }),
      candidate({ x: 350, depth: 3 }),
    ];
    const { accepted } = run(items);
    expect(accepted[0]).toBe(1);
    expect(accepted[1]).toBe(0);
    expect(accepted.indexOf(2)).toBeLessThan(accepted.indexOf(3));
  });
  it("skips behind-camera, clipped, offscreen and nonfinite points", () => {
    const items = [
      candidate({ depth: -1 }),
      candidate({ inView: false }),
      candidate({ x: -1 }),
      candidate({ x: 501 }),
      candidate({ y: -1 }),
      candidate({ y: 401 }),
      candidate({ depth: NaN }),
      candidate({ x: Infinity }),
      candidate(),
    ];
    expect(run(items).accepted).toEqual([8]);
  });
  it("places labels in bounded nearby alternatives with no pairwise overlap", () => {
    const items = Array.from({ length: 40 }, (_, i) =>
      candidate({
        x: 150 + (i % 5) * 8,
        y: 130 + Math.floor(i / 5) * 6,
        depth: i + 1,
      })
    );
    const { scratch, count } = run(items);
    expect(count).toBeGreaterThan(1);
    expect(count).toBeLessThan(items.length);
    for (let i = 0; i < count; i++) {
      const q = items[scratch.accepted[i]],
        x = scratch.left[i],
        y = scratch.top[i];
      expect(x).toBeGreaterThanOrEqual(2);
      expect(y).toBeGreaterThanOrEqual(2);
      expect(x + q.width).toBeLessThanOrEqual(498);
      expect(y + q.height).toBeLessThanOrEqual(398);
      for (let j = 0; j < i; j++) {
        const previous = items[scratch.accepted[j]],
          px = scratch.left[j],
          py = scratch.top[j];
        expect(
          x >= px + previous.width ||
            x + q.width <= px ||
            y >= py + previous.height ||
            y + q.height <= py
        ).toBe(true);
      }
    }
  });
  it("caps dense models at 200 labels, or a caller's smaller limit", () => {
    const items = Array.from({ length: 2000 }, (_, i) =>
      candidate({
        x: 60 + (i % 50) * 110,
        y: 60 + Math.floor(i / 50) * 50,
        depth: i + 1,
      })
    );
    expect(run(items, 6000, 2500).count).toBe(MAX_VISIBLE_LABELS);
    expect(run(items, 6000, 2500, 7).count).toBe(7);
  });
  it("reuses all scratch buffers across changing frames without mutating candidates", () => {
    const items = [candidate(), candidate({ x: 300 })],
      snapshot = JSON.stringify(items),
      scratch = new LabelLayout();
    const order = scratch.order,
      accepted = scratch.accepted,
      left = scratch.left,
      top = scratch.top;
    expect(declutterLabels(items, 500, 400, scratch)).toBe(2);
    expect(declutterLabels(items, 10, 10, scratch)).toBe(0);
    expect(declutterLabels(items, 500, 400, scratch)).toBe(2);
    expect(scratch.order).toBe(order);
    expect(scratch.accepted).toBe(accepted);
    expect(scratch.left).toBe(left);
    expect(scratch.top).toBe(top);
    expect(JSON.stringify(items)).toBe(snapshot);
  });
  it("chooses below or beside the anchor at viewport edges and rejects oversized boxes", () => {
    const items = [
      candidate({ y: 5 }),
      candidate({ x: 5, y: 200 }),
      candidate({ x: 400, y: 300, width: 900 }),
    ];
    const { accepted, scratch } = run(items);
    expect(accepted).toEqual([0, 1]);
    expect(scratch.top[0]).toBe(11);
    expect(scratch.left[1]).toBe(11);
  });
  it("handles empty models, zero-area viewports and zero caps", () => {
    expect(run([]).count).toBe(0);
    expect(run([candidate()], 0, 0).count).toBe(0);
    expect(run([candidate()], 500, 400, 0).count).toBe(0);
  });
  it("matches a simple greedy oracle across spatial-cell and 32-bit-word boundaries", () => {
    let seed = 917;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let frame = 0; frame < 8; frame++) {
      const width = 1100,
        height = 800,
        items = Array.from({ length: 600 }, () =>
          candidate({
            x: random() * width,
            y: random() * height,
            width: 20 + random() * 240,
            height: 16 + random() * 40,
            depth: random() * 1000,
            selected: random() < 0.03,
          })
        );
      const order = items
        .map((q, index) => ({ q, index }))
        .sort(
          (a, b) =>
            Number(b.q.selected) - Number(a.q.selected) ||
            a.q.depth - b.q.depth ||
            a.index - b.index
        );
      const oracle: { index: number; x: number; y: number }[] = [];
      for (const { q, index } of order) {
        if (oracle.length === MAX_VISIBLE_LABELS) break;
        for (let placement = 0; placement < 4; placement++) {
          const x =
            placement === 2
              ? q.x + 6
              : placement === 3
                ? q.x - q.width - 6
                : q.x - q.width / 2;
          const y =
            placement === 0
              ? q.y - q.height - 6
              : placement === 1
                ? q.y + 6
                : q.y - q.height / 2;
          if (
            x < 2 ||
            y < 2 ||
            x + q.width > width - 2 ||
            y + q.height > height - 2
          )
            continue;
          if (
            oracle.some(
              o =>
                x < o.x + items[o.index].width + 3 &&
                x + q.width + 3 > o.x &&
                y < o.y + items[o.index].height + 3 &&
                y + q.height + 3 > o.y
            )
          )
            continue;
          oracle.push({ index, x: Math.fround(x), y: Math.fround(y) });
          break;
        }
      }
      const result = run(items, width, height);
      expect(result.accepted).toEqual(oracle.map(o => o.index));
      expect(Array.from(result.scratch.left.slice(0, result.count))).toEqual(
        oracle.map(o => o.x)
      );
      expect(Array.from(result.scratch.top.slice(0, result.count))).toEqual(
        oracle.map(o => o.y)
      );
    }
  });
  it("uses marks, marks plus sizes, or size-only fallback without inventing drawing marks", () => {
    expect(pieceLabel("B12", "L4X4X1/2", "off")).toBe("");
    expect(pieceLabel("B12", "L4X4X1/2", "marks")).toBe("B12");
    expect(pieceLabel("B12", "L4X4X1/2", "marks+size")).toBe("B12 · L4X4X1/2");
    expect(pieceLabel("", "L4X4X1/2", "marks")).toBe("L4X4X1/2");
    expect(pieceLabel("", "L4X4X1/2", "marks+size")).toBe("L4X4X1/2");
    expect(pieceLabel("B12", "", "marks+size")).toBe("B12");
    expect(pieceLabel("", "", "marks")).toBe("Unknown section");
  });
});
