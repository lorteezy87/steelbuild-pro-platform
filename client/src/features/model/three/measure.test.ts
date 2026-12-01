import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  componentsText,
  measurementLine,
  measureParts,
  realEdges,
  snapPoint,
} from "./measure";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A straight-down view: screen x, y are model x, y scaled 100 pixels per foot. */
const plan = (p: THREE.Vector3) => new THREE.Vector2(p.x * 100, p.y * 100);
const feet = (n: number) => `${n.toFixed(3)} ft`;

describe("realEdges", () => {
  it("drops the diagonal that splits a rectangular face", () => {
    // Half of a 2 x 1 rectangle; the right angle is at the origin, so (2,0)-(0,1) is the split.
    const edges = realEdges([v(0, 0, 0), v(2, 0, 0), v(0, 1, 0)]);
    expect(edges).toHaveLength(2);
    const diagonal = edges.find(
      ([a, b]) => a.distanceTo(b) > 2.1 // sqrt(5)
    );
    expect(diagonal).toBeUndefined();
  });
  it("keeps all three sides of a triangle with no right angle", () => {
    expect(realEdges([v(0, 0, 0), v(2, 0, 0), v(1, 1.5, 0)])).toHaveLength(3);
  });
});

describe("snapPoint", () => {
  const face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    v(0, 0, 0),
    v(2, 0, 0),
    v(0, 1, 0),
  ];
  it("locks onto a corner within reach", () => {
    const result = snapPoint(
      v(0.05, 0.05, 0),
      face,
      new THREE.Vector2(5, 5),
      plan
    );
    expect(result.snap).toBe("corner");
    expect(result.point.toArray()).toEqual([0, 0, 0]);
  });
  it("locks onto a real edge, not the corner-to-corner split", () => {
    // 4 px from the bottom edge (y = 0), far from any corner.
    const bottom = snapPoint(
      v(1, 0.04, 0),
      face,
      new THREE.Vector2(100, 4),
      plan
    );
    expect(bottom.snap).toBe("edge");
    expect(bottom.point.y).toBeCloseTo(0);
    expect(bottom.point.x).toBeCloseTo(1);
    // 3 px from the split (x/2 + y = 1): stays on the surface.
    const nearSplit = snapPoint(
      v(1, 0.47, 0),
      face,
      new THREE.Vector2(100, 47),
      plan
    );
    expect(nearSplit.snap).toBe("surface");
  });
  it("keeps the surface point when nothing is close on screen", () => {
    const result = snapPoint(
      v(0.6, 0.3, 0),
      face,
      new THREE.Vector2(60, 30),
      plan
    );
    expect(result).toMatchObject({ snap: "surface" });
    expect(result.point.toArray()).toEqual([0.6, 0.3, 0]);
  });
  it("ignores corners behind the camera", () => {
    const result = snapPoint(
      v(0.05, 0.05, 0),
      face,
      new THREE.Vector2(5, 5),
      () => null
    );
    expect(result.snap).toBe("surface");
  });
});

describe("measureParts and text", () => {
  it("splits a sloped measurement into plan and vertical legs", () => {
    const parts = measureParts([0, 0, 0], [3, 4, 12]);
    expect(parts.horizontal).toBeCloseTo(5);
    expect(parts.vertical).toBeCloseTo(12);
    expect(parts.total).toBeCloseTo(13);
    expect(componentsText(parts, feet)).toBe("Horiz 5.000 ft · Vert 12.000 ft");
  });
  it("leaves out the legs on a level or plumb measurement", () => {
    expect(
      componentsText(measureParts([0, 0, 10], [25, 0, 10]), feet)
    ).toBeNull();
    expect(
      componentsText(measureParts([5, 5, 0], [5, 5, 24]), feet)
    ).toBeNull();
  });
  it("writes a numbered line for copying", () => {
    expect(
      measurementLine(
        {
          id: 7,
          a: { p: [0, 0, 0], snap: "corner" },
          b: { p: [3, 4, 12], snap: "edge" },
        },
        1,
        feet
      )
    ).toBe("2. 13.000 ft (Horiz 5.000 ft · Vert 12.000 ft)");
  });
});
