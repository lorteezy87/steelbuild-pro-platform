// Measuring on a real IFC file: the corners the reader stores, placed by the upload's saved placement and
// picked through the app's own snap, give the length the file was drawn with.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as THREE from "three";
import type { IfcAPI as IfcApiType } from "web-ifc";
import { defaultImportTransform, METRES_TO_FEET } from "@shared/modelImport";
import { parseIfc } from "../imports/parseIfc";
import { importMatrix } from "./importLayers";
import {
  MEASURE_DOUBT_WARN_FT,
  measureDoubtFt,
  measureParts,
  sixteenthsText,
  snapPoint,
  storageStepFt,
} from "./measure";

const require = createRequire(import.meta.url);
const { IfcAPI, LogLevel } = require("web-ifc") as typeof import("web-ifc");
const bytes = new Uint8Array(
  readFileSync(
    new URL("../imports/__fixtures__/shipping-assembly.ifc", import.meta.url)
  )
);
let api: IfcApiType;
beforeAll(async () => {
  api = new IfcAPI();
  api.SetWasmPath(dirname(require.resolve("web-ifc")) + "/", true);
  await api.Init(undefined, true);
  api.SetLogLevel(LogLevel.LOG_LEVEL_ERROR);
}, 30000);
afterAll(() => api?.Dispose());

const SIXTEENTH_FT = 1 / 192;

/** Every triangle of the upload, in model feet. */
function triangles() {
  const parsed = parseIfc(api, bytes, 1, () => {}),
    matrix = importMatrix(defaultImportTransform());
  const out: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
  for (const batch of parsed.batches)
    for (let i = 0; i + 8 < batch.position.length; i += 9)
      out.push(
        [0, 3, 6].map(o =>
          new THREE.Vector3()
            .fromArray(batch.position, i + o)
            .applyMatrix4(matrix)
        ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]
      );
  return out;
}
/** Looking straight down: 40 screen pixels to the foot. */
const toScreen = (p: THREE.Vector3) => new THREE.Vector2(p.x * 40, -p.y * 40);

describe("measuring an uploaded IFC", () => {
  it('corner to corner along a 3 m beam reads 9\'-10 1/8", within 1/16"', () => {
    const tris = triangles();
    // The first beam of the fixture: a 0.2 m by 0.4 m bar drawn 3 m long, standing on the file's origin.
    const top = Math.max(...tris.flat().map(p => p.z));
    expect(top).toBeCloseTo(3 * METRES_TO_FEET, 4);
    // One corner of the first bar's section, and the corner straight above it.
    const first = tris.flat().filter(p => p.x < 0.2 * METRES_TO_FEET),
      x = Math.min(...first.map(p => p.x)),
      y = Math.min(...first.map(p => p.y));
    const isCorner = (p: THREE.Vector3, z: number) =>
      Math.abs(p.z - z) < 1e-4 &&
      Math.abs(p.x - x) < 1e-4 &&
      Math.abs(p.y - y) < 1e-4;
    // Click a few pixels off each corner, on the face beside it.
    const pickCorner = (z: number) => {
      const tri = tris.find(t => t.some(p => isCorner(p, z)))!;
      const corner = tri.find(p => isCorner(p, z))!;
      const cursor = toScreen(corner).add(new THREE.Vector2(4, 3));
      const hit = corner.clone().add(new THREE.Vector3(0.1, -0.075, 0));
      return { corner, ...snapPoint(hit, tri, cursor, toScreen, () => true) };
    };
    const low = pickCorner(0),
      high = pickCorner(top);
    expect(low.snap).toBe("corner");
    expect(high.snap).toBe("corner");
    // Both picks landed exactly on stored corners, not near them.
    expect(low.point.distanceTo(low.corner)).toBe(0);
    expect(high.point.distanceTo(high.corner)).toBe(0);
    const length = measureParts(
      low.point.toArray(),
      high.point.toArray()
    ).total;
    expect(Math.abs(length - 3 * METRES_TO_FEET)).toBeLessThan(
      SIXTEENTH_FT / 8
    );
  });
  it('across the bar reads its 0.2 m and 0.4 m section, within 1/16"', () => {
    const pts = triangles()
      .flat()
      .filter(p => Math.abs(p.z) < 1e-4);
    const xs = pts.map(p => p.x),
      ys = pts.map(p => p.y);
    // Three bars sit 2 m apart along x; the first spans x from -0.1 m to 0.1 m.
    const first = xs.filter(x => x < 0.2 * METRES_TO_FEET);
    expect(
      Math.abs(Math.max(...first) - Math.min(...first) - 0.2 * METRES_TO_FEET)
    ).toBeLessThan(SIXTEENTH_FT / 8);
    expect(
      Math.abs(Math.max(...ys) - Math.min(...ys) - 0.4 * METRES_TO_FEET)
    ).toBeLessThan(SIXTEENTH_FT / 8);
  });
});

describe("how exact a stored corner can be", () => {
  it('is far finer than 1/16" for a model within a few miles of its origin', () => {
    // 2 km from the origin, file in metres.
    expect(measureDoubtFt(2000, METRES_TO_FEET)).toBeLessThan(SIXTEENTH_FT / 4);
    expect(measureDoubtFt(2000, METRES_TO_FEET)).toBeLessThan(
      MEASURE_DOUBT_WARN_FT
    );
  });
  it('passes 1/32" once the model sits in survey coordinates', () => {
    // State-plane style coordinates: 300 km out.
    const doubt = measureDoubtFt(300_000, METRES_TO_FEET);
    expect(doubt).toBeGreaterThan(MEASURE_DOUBT_WARN_FT);
    expect(storageStepFt(300_000, METRES_TO_FEET)).toBeCloseTo(
      0.03125 * METRES_TO_FEET,
      9
    );
    expect(sixteenthsText(doubt)).toBe("2 1/2 in");
  });
  it("words small doubts in sixteenths, rounded up", () => {
    expect(sixteenthsText(1 / 384)).toBe("1/16 in");
    expect(sixteenthsText(1 / 96)).toBe("1/8 in");
    expect(sixteenthsText(1 / 12)).toBe("1 in");
    expect(storageStepFt(0, 1)).toBe(0);
  });
});
