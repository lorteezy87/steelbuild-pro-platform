import { describe, expect, it } from "vitest";
import type { Seg } from "../pdf";
import { snapIndex } from "./snap";

const seg = (...at: [number, number, number, number]): Seg => [...at, 1, 0, ""];
describe("snapping to the drawing", () => {
  // a beam line crossing a column line, on a 36 x 24 sheet
  const ix = snapIndex(
    [seg(100, 100, 2100, 100), seg(600, 20, 600, 900)],
    2592,
    1728
  );
  it("takes a line's end or a crossing before the line itself", () => {
    expect(ix.near([104, 103], 10)).toEqual({ p: [100, 100], kind: "end" });
    expect(ix.near([605, 96], 10)).toEqual({ p: [600, 100], kind: "cross" });
    expect(ix.near([1500, 105], 10)).toEqual({ p: [1500, 100], kind: "line" });
  });
  it("takes a midpoint over the rest of the line", () => {
    expect(ix.near([1103, 104], 10)).toEqual({ p: [1100, 100], kind: "mid" });
  });
  it("leaves the pointer alone away from any line", () => {
    expect(ix.near([1500, 400], 10)).toBeNull();
  });
  it("snaps to markups given with the lookup", () => {
    const mark: [[number, number], [number, number]] = [
      [1500, 400],
      [1500, 700],
    ];
    expect(ix.near([1502, 402], 10, [mark])).toEqual({
      p: [1500, 400],
      kind: "end",
    });
  });
});
