import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  applyImportTransform,
  defaultImportTransform,
  type ImportTransform,
} from "@shared/modelImport";
import {
  ImportBatchBuilder,
  IMPORT_BATCH_VERTICES,
  importTransfers,
} from "./batches";
import {
  ImportLayers,
  ImportLayerScene,
  importMatrix,
} from "../three/importLayers";
import type { ImportLayer, ParsedImport } from "./types";
const triangle = (z: number, x = 0) =>
  new Float32Array([x - 1, -1, z, x + 1, -1, z, x, 1, z]);
const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
const color: [number, number, number, number] = [0.5, 0.6, 0.7, 1];
const layer = (
  parsed: ParsedImport,
  extra: Partial<ImportLayer> = {}
): ImportLayer => ({
  id: 1,
  name: "Fixture",
  parsed,
  transform: { ...defaultImportTransform(), scale: 1, upAxis: "z" },
  visible: true,
  opacity: 1,
  xray: false,
  ...extra,
});
function build(
  parts: { key: string; z: number; color?: typeof color; x?: number }[]
): ParsedImport {
  const b = new ImportBatchBuilder();
  parts.forEach(p =>
    b.add(p.key, triangle(p.z, p.x), normals, p.color ?? color)
  );
  return {
    batches: b.finish(),
    elements: [],
    nodes: {},
    pieceBounds: b.pieceBounds(),
    meta: {},
  };
}
const ray = () =>
  new THREE.Raycaster(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1));
describe("import transforms", () => {
  it.each(["y", "z"] as const)(
    "matches shared applyImportTransform for %s-up with units, rotation and translation",
    upAxis => {
      for (let i = 0; i < 40; i++) {
        const t: ImportTransform = {
          ...defaultImportTransform(),
          upAxis,
          dx: i * 3.3,
          dy: -i * 0.8,
          dz: i / 4,
          rotationDeg: i * 9 - 180,
          scale: i % 2 ? 1 / 12 : 3.280839895013123,
        };
        const point: [number, number, number] = [i * 0.43 - 3, -i / 7, i * 4];
        const expected = applyImportTransform(t, point),
          actual = new THREE.Vector3(...point).applyMatrix4(importMatrix(t));
        actual
          .toArray()
          .forEach((value, index) =>
            expect(value).toBeCloseTo(expected[index], 9)
          );
      }
    }
  );
  it("rejects invalid placements rather than poisoning viewer matrices", () => {
    expect(() =>
      importMatrix({ ...defaultImportTransform(), scale: 0 })
    ).toThrow();
  });
});
describe("import batches and picking", () => {
  it("merges same-colour triangles with original face ranges, bounds and transferable BVHs", () => {
    const p = build([
      { key: "a", z: 2 },
      { key: "b", z: 0 },
    ]);
    expect(p.batches).toHaveLength(1);
    expect(p.batches[0].ranges).toEqual([
      { key: "a", end: 1 },
      { key: "b", end: 2 },
    ]);
    expect(p.pieceBounds).toEqual([
      ["a", { min: [-1, -1, 2], max: [1, 1, 2] }],
      ["b", { min: [-1, -1, 0], max: [1, 1, 0] }],
    ]);
    expect(importTransfers(p)).toContain(p.batches[0].position.buffer);
    expect(importTransfers(p).length).toBe(new Set(importTransfers(p)).size);
  });
  it("splits oversized parts into bounded batches without losing a triangle/key", () => {
    const b = new ImportBatchBuilder(),
      positions = new Float32Array((IMPORT_BATCH_VERTICES + 3) * 3),
      n = new Float32Array(positions.length);
    for (let offset = 0; offset < positions.length; offset += 9) {
      positions.set(triangle(0, offset / 9), offset);
      n.set(normals, offset);
    }
    b.add("large", positions, n, color);
    const batches = b.finish();
    expect(batches.map(b => b.position.length / 3)).toEqual([
      IMPORT_BATCH_VERTICES,
      3,
    ]);
    expect(batches.map(b => b.ranges[0].key)).toEqual(["large", "large"]);
    expect(b.triangles).toBe(positions.length / 9);
  });
  it("rejects malformed/non-finite meshes", () => {
    const b = new ImportBatchBuilder();
    expect(() => b.add("a", new Float32Array(4), normals, color)).toThrow(
      /Damaged/
    );
    const p = triangle(0);
    p[0] = NaN;
    expect(() => b.add("a", p, normals, color)).toThrow(/coordinates/);
  });
  it("uses first-hit only for every unfiltered batch and restores caller raycaster state", () => {
    const imports = new ImportLayers();
    imports.set([
      layer(
        build([
          { key: "near", z: 2 },
          { key: "far", z: 0 },
        ])
      ),
    ]);
    const rc = ray(),
      flags: unknown[] = [],
      mesh = imports.meshes[0],
      original = mesh.raycast;
    mesh.raycast = function (rc, hits) {
      flags.push(rc.firstHitOnly);
      original.call(this, rc, hits);
    };
    const deeper = vi.spyOn(rc, "intersectObject");
    rc.firstHitOnly = false;
    expect(imports.pick(rc)).toEqual({ key: "near", distance: 8 });
    expect(flags).toEqual([true]);
    expect(deeper).not.toHaveBeenCalled();
    expect(rc.firstHitOnly).toBe(false);
    imports.dispose();
  });
  it("requests deeper hits only for a filtered batch, then compares against nearer visible batches", () => {
    const imports = new ImportLayers(),
      parsed = build([
        { key: "hidden", z: 3 },
        { key: "deep", z: 0 },
        { key: "visible", z: 2, color: [1, 0, 0, 1] },
      ]);
    imports.set([layer(parsed, { keys: new Set(["deep", "visible"]) })]);
    const rc = ray(),
      flags: boolean[][] = imports.meshes.map(() => []);
    imports.meshes.forEach((mesh, i) => {
      const original = mesh.raycast;
      mesh.raycast = function (rc, hits) {
        flags[i].push(rc.firstHitOnly!);
        original.call(this, rc, hits);
      };
    });
    const deeper = vi.spyOn(rc, "intersectObject");
    expect(imports.pick(rc)).toEqual({ key: "visible", distance: 8 });
    expect(deeper).toHaveBeenCalledTimes(1);
    expect(deeper.mock.calls[0][0]).toBe(imports.meshes[0]);
    expect(flags).toEqual([[true, false], [true]]);
    imports.set([layer(parsed, { keys: new Set(["deep"]) })]);
    expect(imports.pick(rc)).toEqual({ key: "deep", distance: 10 });
    imports.set([layer(parsed, { visible: false })]);
    expect(imports.pick(rc)).toBeNull();
    imports.dispose();
  });
  it("updates selection/stage/filter alpha in-place and transformed bounds without regenerating batches", () => {
    const parsed = build([
        { key: "a", z: 2 },
        { key: "b", z: 0 },
      ]),
      scene = new ImportLayerScene(layer(parsed));
    const mesh = scene.meshes[0];
    scene.update(
      layer(parsed, {
        keys: new Set(["a"]),
        stageColors: new Map([["a", "#ff0000"]]),
        opacity: 0.5,
        xray: true,
        transform: {
          ...defaultImportTransform(),
          scale: 1,
          upAxis: "z",
          dx: 4,
        },
      })
    );
    const attribute = mesh.geometry.getAttribute("color");
    expect(attribute.getX(0)).toBe(1);
    expect(attribute.getW(3)).toBe(0);
    expect(scene.bounds().min.x).toBe(3);
    expect((mesh.material as THREE.Material).opacity).toBe(0.5);
    expect((mesh.material as THREE.Material).depthTest).toBe(false);
    scene.setSelected(["a"]);
    expect(attribute.getY(0)).toBeGreaterThan(0);
    expect(scene.meshes[0]).toBe(mesh);
    scene.dispose();
  });
  it("visits only old/new hover and selection's symmetric difference, uploads only their spans", () => {
    const parsed = build(["a", "b", "c", "d"].map((key, i) => ({ key, z: i })));
    const stageColors = new Map([
        ["a", "#ff0000"],
        ["b", "#00ff00"],
      ]),
      scene = new ImportLayerScene(layer(parsed, { stageColors }));
    const attribute = scene.meshes[0].geometry.getAttribute(
      "color"
    ) as THREE.BufferAttribute;
    const paint = vi.spyOn(
      scene as unknown as {
        paintKey(key: string, changed: Set<THREE.BufferAttribute>): void;
      },
      "paintKey"
    );
    const stageLookup = vi.spyOn(stageColors, "get"),
      rangesRead = vi.fn();
    for (const range of parsed.batches[0].ranges) {
      const key = range.key;
      Object.defineProperty(range, "key", {
        get: () => {
          rangesRead();
          return key;
        },
      });
    }
    attribute.clearUpdateRanges();
    scene.setHover("a");
    expect(paint.mock.calls.map(([key]) => key)).toEqual(["a"]);
    expect(attribute.updateRanges).toEqual([{ start: 0, count: 12 }]);
    paint.mockClear();
    attribute.clearUpdateRanges();
    scene.setHover("b");
    expect(paint.mock.calls.map(([key]) => key)).toEqual(["a", "b"]);
    expect(attribute.updateRanges).toEqual([
      { start: 0, count: 12 },
      { start: 12, count: 12 },
    ]);
    expect(attribute.getX(0)).toBe(1);
    expect(attribute.getY(0)).toBe(0); // a restores its cached stage colour.
    scene.setSelected(["a", "c"]);
    paint.mockClear();
    attribute.clearUpdateRanges();
    scene.setSelected(["b", "c"]);
    expect(paint.mock.calls.map(([key]) => key)).toEqual(["a", "b"]); // c is unchanged; d never visited.
    expect(attribute.updateRanges).toEqual([
      { start: 0, count: 12 },
      { start: 12, count: 12 },
    ]);
    paint.mockClear();
    attribute.clearUpdateRanges();
    const version = attribute.version;
    scene.setSelected(["c", "b", "b"]);
    scene.setHover("b");
    expect(paint).not.toHaveBeenCalled();
    expect(attribute.version).toBe(version);
    expect(attribute.updateRanges).toEqual([]);
    expect(stageLookup).not.toHaveBeenCalled();
    expect(rangesRead).not.toHaveBeenCalled();
    scene.dispose();
  });
  it("indexes a key spanning different batches/colours and fully restyles only on relevant changes", () => {
    const parsed = build([
      { key: "a", z: 3 },
      { key: "b", z: 2 },
      { key: "a", z: 1, color: [1, 0, 0, 0.7] },
    ]);
    const initial = layer(parsed),
      scene = new ImportLayerScene(initial);
    const paint = vi.spyOn(
      scene as unknown as {
        paintKey(key: string, changed: Set<THREE.BufferAttribute>): void;
      },
      "paintKey"
    );
    scene.update({
      ...initial,
      opacity: 0.4,
      xray: true,
      transform: { ...initial.transform, dx: 10 },
    });
    expect(paint).not.toHaveBeenCalled();
    scene.setHover("a");
    expect(paint.mock.calls.map(([key]) => key)).toEqual(["a"]);
    const attributes = scene.meshes.map(mesh =>
      mesh.geometry.getAttribute("color")
    );
    expect(attributes[0].getX(0)).toBeCloseTo(attributes[1].getX(0));
    expect(attributes[1].getW(0)).toBeCloseTo(0.7);
    scene.setHover(null);
    expect(attributes[0].getX(0)).toBeCloseTo(0.5);
    expect(attributes[1].getX(0)).toBe(1);
    paint.mockClear();
    scene.update({
      ...initial,
      keys: new Set(["b"]),
      stageColors: new Map([["b", "#0000ff"]]),
    });
    expect(paint.mock.calls.map(([key]) => key)).toEqual(["a", "b"]);
    expect(attributes[0].getW(0)).toBe(0);
    expect(attributes[1].getW(0)).toBe(0);
    expect(attributes[0].getZ(3)).toBe(1);
    parsed.batches[0].color[0] = 0.2;
    scene.update(initial);
    expect(attributes[0].getX(0)).toBeCloseTo(0.2);
    expect(attributes[0].getW(0)).toBe(1);
    scene.dispose();
  });
  it("keeps 50,000-range hover updates well under 2 ms (warmed batch median, not single-call wall time)", () => {
    const builder = new ImportBatchBuilder();
    for (let i = 0; i < 50_000; i++)
      builder.add(`unit:${i}`, triangle(0, i * 3), normals, color);
    const parsed: ParsedImport = {
      batches: builder.finish(),
      elements: [],
      nodes: {},
      pieceBounds: builder.pieceBounds(),
      meta: {},
    };
    const scene = new ImportLayerScene(layer(parsed));
    const attributes = scene.meshes.map(
      mesh => mesh.geometry.getAttribute("color") as THREE.BufferAttribute
    );
    const hover = (i: number) => {
      scene.setHover(`unit:${i % 50_000}`);
      attributes.forEach(attribute => attribute.clearUpdateRanges());
    };
    try {
      for (let i = 0; i < 300; i++) hover(i);
      const samples: number[] = [],
        iterations = 200;
      for (let batch = 0; batch < 7; batch++) {
        const start = performance.now();
        for (let i = 0; i < iterations; i++) hover(batch * iterations + i);
        samples.push((performance.now() - start) / iterations);
      }
      const median = samples.sort((a, b) => a - b)[
        Math.floor(samples.length / 2)
      ];
      console.info(
        `50k import hover: median ${median.toFixed(5)} ms/update; samples ${samples.map(s => s.toFixed(5)).join(", ")}`
      );
      // Generous vs the measured microsecond-scale path; warmed medians resist JIT/GC/scheduler noise.
      // The deterministic visit-count test above also rejects an O(all-ranges) regression.
      expect(median).toBeLessThan(2);
    } finally {
      scene.dispose();
    }
  }, 30_000);
  it("removes/replaces layer resources exactly once and clears mesh ownership/BVH references", () => {
    const imports = new ImportLayers(),
      parsed = build([{ key: "a", z: 1 }]);
    imports.set([layer(parsed)]);
    const mesh = imports.meshes[0],
      gd = vi.fn(),
      md = vi.fn();
    mesh.geometry.addEventListener("dispose", gd);
    (mesh.material as THREE.Material).addEventListener("dispose", md);
    imports.set([layer(parsed, { opacity: 0.5 })]);
    expect(imports.meshes[0]).toBe(mesh);
    expect(gd).not.toHaveBeenCalled();
    imports.set([]);
    expect(gd).toHaveBeenCalledTimes(1);
    expect(md).toHaveBeenCalledTimes(1);
    expect(mesh.geometry.boundsTree).toBeNull();
    expect(imports.pick(ray())).toBeNull();
    imports.dispose();
    imports.dispose();
    expect(gd).toHaveBeenCalledTimes(1);
    expect(imports.root.children).toHaveLength(0);
  });
});
