import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { acceleratedRaycast, disposeBoundsTree } from "three-mesh-bvh";
import { MD } from "../domain";
import { project } from "../fixtures";
import { MS } from "../space";
import {
  buildBatches,
  buildTransfers,
  unpackGeometry,
  MAX_BATCH_VERTICES,
} from "./buildBatches";
import {
  indexMemberRanges,
  overlayGeometries,
  MAX_OUTLINE_VERTICES,
  freezeTransform,
} from "./overlays";
import { keyAtFace } from "./picking";

const makeModel = () => {
  const { sheets, recs } = project();
  return MS.build(sheets, recs, MD.noSettings());
};
describe("transferable steel batches", () => {
  it("round trips real worker transfers with UVs, bounds, indirect trees and original face keys", () => {
    const model = makeModel(),
      before = JSON.stringify(model);
    const result = buildBatches(model);
    expect(JSON.stringify(model)).toBe(before);
    const transfers = buildTransfers(result);
    const received = structuredClone(result, { transfer: transfers });
    expect(result.steel[0].position.byteLength).toBe(0);
    expect(received.foundations.length).toBeGreaterThan(0);
    const material = new THREE.MeshBasicMaterial();
    for (const batch of received.steel) {
      const geometry = unpackGeometry(batch);
      expect(geometry.index).toBeNull();
      expect(geometry.getAttribute("uv").count).toBe(
        geometry.getAttribute("position").count
      );
      expect(geometry.getAttribute("position").count).toBeLessThanOrEqual(
        MAX_BATCH_VERTICES
      );
      const mesh = new THREE.Mesh(geometry, material);
      mesh.raycast = acceleratedRaycast;
      freezeTransform(mesh);
      mesh.updateMatrixWorld();
      const range = batch.ranges[0];
      const positions = geometry.getAttribute("position");
      const center = new THREE.Vector3()
        .fromBufferAttribute(positions, 0)
        .add(new THREE.Vector3().fromBufferAttribute(positions, 1))
        .add(new THREE.Vector3().fromBufferAttribute(positions, 2))
        .multiplyScalar(1 / 3);
      const normal = new THREE.Vector3().fromBufferAttribute(
        geometry.getAttribute("normal"),
        0
      );
      const ray = new THREE.Raycaster(
        center.clone().addScaledVector(normal, 0.01),
        normal.clone().negate()
      );
      ray.firstHitOnly = true;
      const hit = ray.intersectObject(mesh)[0];
      expect(hit).toBeDefined();
      expect(keyAtFace(batch.ranges, hit.faceIndex!)).toBe(range.key);
      expect(Math.floor(hit.face!.a / 3)).toBe(hit.faceIndex);
      disposeBoundsTree.call(geometry);
      expect(geometry.boundsTree).toBeNull();
      geometry.dispose();
    }
    material.dispose();
  });
  it("copies overlays byte-for-byte from batch positions/normals and does not mutate source data", () => {
    const built = buildBatches(makeModel());
    const batches = built.steel.map(b => ({
      geometry: unpackGeometry(b),
      ranges: b.ranges,
    }));
    const members = indexMemberRanges(batches);
    const key = [...members.keys()][1],
      range = members.get(key)!;
    const { geometries, outlines } = overlayGeometries(
      [key, "missing"],
      members
    );
    expect(outlines).toBe(true);
    expect(geometries).toHaveLength(1);
    for (const name of ["position", "normal"]) {
      const source = range.geometry.getAttribute(name).array;
      const expected = source.slice(
        range.start * 3,
        (range.start + range.count) * 3
      );
      expect(geometries[0].getAttribute(name).array).toEqual(expected);
      expect(geometries[0].getAttribute(name).array).not.toBe(source);
    }
    geometries.forEach(g => g.dispose());
    batches.forEach(b => {
      disposeBoundsTree.call(b.geometry);
      b.geometry.dispose();
    });
  });
  it("caps edges by TOTAL selected vertices and splits large fill overlays", () => {
    const source = new THREE.BufferGeometry();
    for (const name of ["position", "normal"])
      source.setAttribute(
        name,
        new THREE.BufferAttribute(new Float32Array(3000 * 3), 3)
      );
    const members = new Map(
      Array.from(
        { length: 500 },
        (_, i) =>
          [String(i), { geometry: source, start: 0, count: 3000 }] as const
      )
    );
    const small = overlayGeometries(
      Array.from({ length: MAX_OUTLINE_VERTICES / 3000 }, (_, i) => String(i)),
      members
    );
    const bulk = overlayGeometries([...members.keys()], members);
    expect(small.outlines).toBe(true);
    expect(bulk.outlines).toBe(false);
    expect(bulk.geometries.length).toBeGreaterThan(1);
    expect(
      bulk.geometries.every(
        g => g.getAttribute("position").count <= MAX_BATCH_VERTICES
      )
    ).toBe(true);
    expect(
      bulk.geometries.reduce((n, g) => n + g.getAttribute("position").count, 0)
    ).toBe(1_500_000);
    [...small.geometries, ...bulk.geometries, source].forEach(g => g.dispose());
  });
  it("provides stable default bounds for an empty filtered model", () => {
    const built = buildBatches({ pieces: [], cols: [] });
    expect(built.steel).toEqual([]);
    expect(built.bounds).toEqual({ min: [-5, -5, -1], max: [5, 5, 10] });
  });
});

describe("steel edge lines", () => {
  it("outlines every member in model space and tags each line with the member's size", async () => {
    const { buildBatches } = await import("./buildBatches");
    const { MS } = await import("../space");
    const beam = {
      key: "b1",
      rid: "r",
      sid: 1,
      sheet: "S1",
      g: 0,
      lvl: "Roof",
      seq: "1",
      mark: "B1",
      size: "W24X55",
      k: "beam",
      pid: "1",
      rev: 1,
      pg: 1,
      a: [0, 0, 20, 0],
      len: 20,
      st: "ok",
      lb: null,
      tone: "ok",
      p0: [0, 0],
      p1: [20, 0],
      z: 20,
      noElev: false,
      shape: MS.shape({ k: "beam", size: "W24X55" }),
    };
    const result = buildBatches({ pieces: [beam], cols: [] } as never, {
      accelerate: false,
    });
    expect(result.edges.length).toBe(1);
    const { position, scale } = result.edges[0];
    expect(position.length % 6).toBe(0);
    expect(scale.length).toBe(position.length / 3);
    // Every line lies within the beam's own box, from x 0 to 20 at the top of steel z = 20.
    for (let i = 0; i < position.length; i += 3) {
      expect(position[i]).toBeGreaterThanOrEqual(-1e-4);
      expect(position[i]).toBeLessThanOrEqual(20 + 1e-4);
      expect(position[i + 2]).toBeLessThanOrEqual(20 + 1e-4);
    }
    // Tagged with the larger of the section's depth and width, in feet (W24X55 is about 23.6 in deep).
    expect(scale[0]).toBeGreaterThan(1.9);
    expect(scale[0]).toBeLessThan(2.1);
    // Long lines run the full length: the flange tips and web-to-flange corners.
    let fullLength = 0;
    for (let i = 0; i < position.length; i += 6)
      if (Math.abs(position[i + 3] - position[i]) > 19.9) fullLength++;
    expect(fullLength).toBeGreaterThanOrEqual(8);
  });
});
