import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  componentsText,
  measurementLine,
  measureParts,
  isFeatureEdge,
  snapPoint,
} from "./measure";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A straight-down view: screen x, y are model x, y scaled 100 pixels per foot. */
const plan = (p: THREE.Vector3) => new THREE.Vector2(p.x * 100, p.y * 100);
const feet = (n: number) => `${n.toFixed(3)} ft`;

describe("isFeatureEdge", () => {
  const up = v(0, 0, 1);
  it("treats an open side as an edge", () => {
    expect(isFeatureEdge(up, null)).toBe(true);
  });
  it("ignores a seam between two triangles of one flat face", () => {
    expect(isFeatureEdge(up, v(0, 0, 1))).toBe(false);
    // A gently curved face (a 30-degree fillet segment) is not a corner either.
    expect(
      isFeatureEdge(up, v(0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)))
    ).toBe(false);
  });
  it("keeps a real corner, such as a flange tip", () => {
    expect(isFeatureEdge(up, v(1, 0, 0))).toBe(true);
  });
});

describe("snapPoint", () => {
  const face: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    v(0, 0, 0),
    v(2, 0, 0),
    v(0, 1, 0),
  ];
  // The side from (2,0) to (0,1) is a seam inside the face; the other two are real edges.
  const isEdge = (a: THREE.Vector3, b: THREE.Vector3) =>
    !(a.x + b.x === 2 && a.y + b.y === 1);
  it("locks onto a corner within reach", () => {
    const result = snapPoint(
      v(0.05, 0.05, 0),
      face,
      new THREE.Vector2(5, 5),
      plan,
      isEdge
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
      plan,
      isEdge
    );
    expect(bottom.snap).toBe("edge");
    expect(bottom.point.y).toBeCloseTo(0);
    expect(bottom.point.x).toBeCloseTo(1);
    // 3 px from the seam (x/2 + y = 1): stays on the surface.
    const nearSplit = snapPoint(
      v(1, 0.47, 0),
      face,
      new THREE.Vector2(100, 47),
      plan,
      isEdge
    );
    expect(nearSplit.snap).toBe("surface");
  });
  it("keeps the surface point when nothing is close on screen", () => {
    const result = snapPoint(
      v(0.6, 0.3, 0),
      face,
      new THREE.Vector2(60, 30),
      plan,
      isEdge
    );
    expect(result).toMatchObject({ snap: "surface" });
    expect(result.point.toArray()).toEqual([0.6, 0.3, 0]);
  });
  it("ignores corners behind the camera", () => {
    const result = snapPoint(
      v(0.05, 0.05, 0),
      face,
      new THREE.Vector2(5, 5),
      () => null,
      isEdge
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
