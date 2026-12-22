// Markup geometry: stored points are cleaned, shapes reshape by their points or box, measurements read in feet.
import { describe, expect, it } from "vitest";
import {
  cloudArcs,
  handles,
  lock45,
  mayChange,
  measureText,
  polyArea,
  reshape,
  toFrac,
  type P2,
} from "./marks";
import { markAt, marksIn, onMark } from "./hit";
import { toolForKey } from "./tools";
import { fitText, newCallout, textBox, wrapText } from "./words";

describe("markups", () => {
  it("points are stored as clamped, rounded fractions of the page", () => {
    expect(
      toFrac(
        [
          [-10, 2000],
          [Number.NaN, 5],
          [123.456789, 500],
        ],
        1000,
        1000
      )
    ).toEqual([
      [0, 1],
      [0.12346, 0.5],
    ]);
  });
  it("long pen strokes are thinned but keep their last point", () => {
    const pts: P2[] = Array.from({ length: 1001 }, (_, i) => [i, i]);
    const f = toFrac(pts, 1000, 1000, 400);
    expect(f.length).toBeLessThanOrEqual(401);
    expect(f[f.length - 1]).toEqual([1, 1]);
  });
  it("lines reshape by their points, the rest by their box", () => {
    expect(
      handles("arrow", [
        [0, 0],
        [10, 10],
      ])
    ).toEqual([
      [0, 0],
      [10, 10],
    ]);
    expect(handles("text", [[5, 5]])).toEqual([]);
    expect(
      handles("pen", [
        [0, 0],
        [10, 0],
        [10, 20],
      ]).length
    ).toBe(4);
    expect(
      reshape(
        "arrow",
        [
          [0, 0],
          [10, 10],
        ],
        "h",
        1,
        5,
        -5
      )
    ).toEqual([
      [0, 0],
      [15, 5],
    ]);
    expect(
      reshape(
        "pen",
        [
          [0, 0],
          [10, 10],
        ],
        "move",
        -1,
        2,
        3
      )
    ).toEqual([
      [2, 3],
      [12, 13],
    ]);
    // dragging the bottom-right corner of a pen stroke's box doubles it about the top-left corner
    expect(
      reshape(
        "pen",
        [
          [0, 0],
          [5, 10],
          [10, 10],
        ],
        "h",
        2,
        10,
        10
      )
    ).toEqual([
      [0, 0],
      [10, 20],
      [20, 20],
    ]);
  });
  it("measurements read in feet and square feet at the page's scale", () => {
    expect(
      measureText(
        "length",
        [
          [0, 0],
          [30, 40],
        ],
        0.5
      )
    ).toBe("25'-0\"");
    expect(
      measureText(
        "length",
        [
          [0, 0],
          [30, 40],
        ],
        null
      )
    ).toBe("set the scale");
    expect(
      polyArea([
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ])
    ).toBe(100);
    expect(
      measureText(
        "area",
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        2
      )
    ).toBe("400 sq ft");
    expect(
      measureText(
        "count",
        [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
        null
      )
    ).toBe("Count: 3");
  });
  it("clouds close around their box", () => {
    const a = cloudArcs(0, 0, 100, 50, 1000, 1000);
    expect(a[a.length - 1]).toMatchObject({ x: 0, y: 0 });
    expect(a.every(q => q.r > 0)).toBe(true);
  });
  it("the topmost markup under the pointer is picked", () => {
    const ms = [
      {
        id: 1,
        kind: "rect",
        points: [
          [0.1, 0.1],
          [0.5, 0.5],
        ] as [number, number][],
      },
      {
        id: 2,
        kind: "rect",
        points: [
          [0.2, 0.2],
          [0.3, 0.3],
        ] as [number, number][],
      },
    ];
    expect(markAt(ms, [250, 250], 1000, 1000, 2)?.id).toBe(2);
    expect(markAt(ms, [450, 450], 1000, 1000, 2)?.id).toBe(1);
    expect(markAt(ms, [900, 900], 1000, 1000, 2)).toBeNull();
    // text is hit on its words, not just its anchor point
    const t = [
      {
        id: 3,
        kind: "text",
        note: "VERIFY IN FIELD",
        points: [[0.1, 0.5]] as [number, number][],
      },
    ];
    expect(markAt(t, [150, 497], 1000, 1000, 1)?.id).toBe(3);
  });
  const box = (kind: string, style?: { fill: string }) => ({
    kind,
    style,
    points: [
      [0.1, 0.1],
      [0.5, 0.5],
    ] as [number, number][],
  });
  it("an empty outline is hit on its line, a filled one anywhere in it", () => {
    for (const kind of ["rect", "cloud", "ellipse"]) {
      const hit = (p: P2, fill?: string) =>
        onMark(box(kind, fill ? { fill } : undefined), p, 1000, 1000, 5);
      expect(hit([300, 300])).toBe(false);
      expect(hit([300, 102])).toBe(true);
      expect(hit([300, 300], "#ff0000")).toBe(true);
    }
    // the corner of an ellipse's box is not on the ellipse
    expect(onMark(box("ellipse"), [102, 102], 1000, 1000, 5)).toBe(false);
  });
  it("a selection box takes what is inside, or all it touches when dragged leftwards", () => {
    const ms = [box("rect")];
    expect(marksIn(ms, [50, 50], [300, 300], 1000, 1000)).toEqual([]);
    expect(marksIn(ms, [300, 300], [50, 50], 1000, 1000)).toEqual(ms);
    expect(marksIn(ms, [50, 50], [600, 600], 1000, 1000)).toEqual(ms);
  });
  it("a running length adds up its pieces", () => {
    const run: P2[] = [
      [0, 0],
      [30, 0],
      [30, 40],
    ];
    expect(measureText("length", run, 1)).toBe("70'-0\"");
  });
  it("Shift holds a line to 45 degrees", () => {
    const [x, y] = lock45([0, 0], [100, 8]);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(0);
    const [u, v] = lock45([0, 0], [100, 90]);
    expect(u).toBeCloseTo(v);
  });
  it("words wrap to their box, breaking a word only when it can't fit", () => {
    expect(wrapText("check the weld", 10, 60)).toEqual(["check the", "weld"]);
    expect(wrapText("a\nb", 10, 60)).toEqual(["a", "b"]);
    const long = wrapText("W14X90W14X90W14X90", 10, 60);
    expect(long.length).toBeGreaterThan(1);
    expect(long.join("")).toBe("W14X90W14X90W14X90");
  });
  it("a callout stays on the page, grows with its words, and moves tip and box apart", () => {
    const c = newCallout([950, 500], [990, 995], 1000, 1000),
      b = textBox("callout", c)!;
    expect(b.x + b.w).toBeLessThanOrEqual(1000);
    expect(b.y + b.h).toBeLessThanOrEqual(1000);
    const tall = textBox("callout", fitText("callout", c, "a\nb\nc", 8))!;
    expect(tall.h).toBeGreaterThan(b.h);
    const tip = reshape("callout", c, "h", 0, -10, 0);
    expect(tip).toEqual([[940, 500], c[1], c[2]]);
    const corner = reshape("callout", c, "h", 3, 5, 5);
    expect(corner[0]).toEqual(c[0]);
    expect(corner[1]).toEqual(c[1]);
    expect(corner[2][0]).toBeCloseTo(c[2][0] + 5);
  });
  it("shortcuts pick the tool they name", () => {
    const press = (key: string, shiftKey = false, altKey = false) =>
      toolForKey({ key, code: "Key" + key.toUpperCase(), shiftKey, altKey })
        ?.id;
    expect(press("p")).toBe("pen");
    expect(press("P", true)).toBe("polygon");
    expect(press("a", true, true)).toBe("area");
    expect(press("x")).toBeUndefined();
  });
  it("only the author or an editor changes a markup", () => {
    expect(mayChange({ createdBy: 4 }, 4, true, false)).toBe(true);
    expect(mayChange({ createdBy: 5 }, 4, true, false)).toBe(false);
    expect(mayChange({ createdBy: 5 }, 4, true, true)).toBe(true);
    expect(mayChange({ createdBy: 4 }, 4, false, true)).toBe(false);
  });
});
