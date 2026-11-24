import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { acceleratedRaycast, disposeBoundsTree } from "three-mesh-bvh";
import { MD } from "../domain";
import { project } from "../fixtures";
import { MS, type MPiece } from "../space";
import {
  MemberGeometry,
  sectionKind,
  sectionProfile,
  type SectionKind,
} from "./geometry";
import { buildBatches, buildTransfers, unpackGeometry } from "./buildBatches";
import { keyAtFace } from "./picking";
import { indexMemberRanges, overlayGeometries } from "./overlays";

const examples: [string, SectionKind, number, number, number?][] = [
  ["L4X4X1/2", "L", 4, 4, 0.5],
  ["L3-1/2X3-1/2X1/4", "L", 3.5, 3.5, 0.25],
  ["L6X4X3/8", "L", 6, 4, 0.375],
  ["2L4X3X3/8", "2L", 4, 6.375, 0.375],
  ["HSS8X6X1/4", "HSS", 8, 6, 0.25],
  ["HSS3-1/2X3-1/2X1/4", "HSS", 3.5, 3.5, 0.25],
  ["HSS6.625X.280", "tube", 6.625, 6.625, 0.28],
  ["HSS6.000X0.250", "tube", 6, 6, 0.25],
  ["HSS4.500X0.237", "tube", 4.5, 4.5, 0.237],
  ["PIPE6STD", "tube", 6.625, 6.625, 6.625 * 0.06],
  ["PIPE 6 STD", "tube", 6.625, 6.625, 6.625 * 0.06],
  ["PIPE6XS", "tube", 6.625, 6.625, 6.625 * 0.08],
  ["PIPE3-1/2STD", "tube", 4, 4, 4 * 0.06],
  ["PL1/2X6", "plate", 0.5, 6],
  ["PL3/4X10", "plate", 0.75, 10],
  ["FB1/2X3", "plate", 0.5, 3],
  ["WT6X20", "T", 6, Math.sqrt(20)],
  ["MT5X4", "T", 5, 3],
  ["ST6X17.5", "T", 6, Math.sqrt(17.5)],
];
const base = () => {
  const { sheets, recs } = project();
  return MS.build(sheets, recs, MD.noSettings());
};
const member = (size: string, index = 0): MPiece => ({
  ...base().pieces[0],
  key: `shape:${index}`,
  mark: `B${index}`,
  size,
  p0: [index * 3, 0],
  p1: [index * 3, 12],
  z: 10,
  shape: MS.shape({ k: "beam", size }),
});

describe("O73 nominal steel sections", () => {
  it.each(examples)(
    "parses and extrudes %s as %s",
    (size, kind, depth, width, wall) => {
      const q = member(size),
        f = new MemberGeometry();
      expect(q.shape.unknown).toBeUndefined();
      expect(sectionKind(size, q.shape)).toBe(kind);
      expect(q.shape.d).toBeCloseTo(depth);
      expect(q.shape.b).toBeCloseTo(width);
      if (wall != null) {
        expect(q.shape.tf).toBeCloseTo(wall);
        expect(q.shape.tw).toBeCloseTo(wall);
      }
      const geometry = f.piece(q)!;
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.max.z).toBeCloseTo(q.z);
      expect(
        geometry.boundingBox!.max.z - geometry.boundingBox!.min.z
      ).toBeCloseTo(depth / 12);
      expect(
        geometry.boundingBox!.max.x - geometry.boundingBox!.min.x
      ).toBeCloseTo(width / 12);
      expect(
        Array.from(geometry.getAttribute("position").array).every(
          Number.isFinite
        )
      ).toBe(true);
      expect(
        Array.from(geometry.getAttribute("normal").array).every(Number.isFinite)
      ).toBe(true);
      geometry.dispose();
      f.dispose();
    }
  );
  const pipes: [string, number][] = [
    ["1/2", 0.84],
    ["3/4", 1.05],
    ["1", 1.315],
    ["1-1/4", 1.66],
    ["1-1/2", 1.9],
    ["2", 2.375],
    ["2-1/2", 2.875],
    ["3", 3.5],
    ["3-1/2", 4],
    ["4", 4.5],
    ["5", 5.563],
    ["6", 6.625],
    ["8", 8.625],
    ["10", 10.75],
    ["12", 12.75],
  ];
  it.each(pipes)(
    "maps PIPE%s nominal size to OD %s for STD/XS/XXS",
    (nps, od) => {
      for (const [schedule, ratio] of [
        ["STD", 0.06],
        ["XS", 0.08],
        ["XXS", 0.16],
      ] as const) {
        const shape = MS.shape({ k: "beam", size: `PIPE${nps}${schedule}` });
        expect(shape.d).toBe(od);
        expect(shape.b).toBe(od);
        expect(shape.tw).toBeCloseTo(od * ratio);
        expect(sectionKind(`PIPE${nps}${schedule}`, shape)).toBe("tube");
      }
    }
  );
  it.each(["W24X55", "S12X35", "M10X12", "HP12X53", "C12X30", "MC10X25"])(
    "retains %s section behaviour",
    size => {
      const shape = MS.shape({ k: "beam", size });
      expect(shape.t).toBe("I");
      expect(shape.d).toBe(Number(/\d+/.exec(size)![0]));
      expect(sectionKind(size, shape)).toBe(
        size.startsWith("C") || size.startsWith("MC") ? "C" : "I"
      );
    }
  );
  it.each([
    "",
    "unknown",
    "L4X4X1/0",
    "HSS6X4X0",
    "HSS6X5",
    "PIPE7STD",
    "PIPE6BAD",
    "PL0X6",
    "WT0X20",
    "L4X4X1/2garbage",
  ])("safely keeps fallback box for %s", size => {
    const q = member(size),
      f = new MemberGeometry();
    expect(q.shape).toEqual({ t: "box", d: 8, b: 6, unknown: true });
    expect(sectionKind(size, q.shape)).toBe("box");
    const geometry = f.piece(q)!;
    expect(
      Array.from(geometry.getAttribute("position").array).every(Number.isFinite)
    ).toBe(true);
    geometry.dispose();
    f.dispose();
  });
  it("keeps round and rectangular HSS open through their longitudinal axis", () => {
    for (const size of ["HSS8X6X1/4", "HSS6.625X.280", "PIPE6STD"]) {
      const q = member(size),
        f = new MemberGeometry(),
        g = f.piece(q)!;
      const profile = sectionProfile(size, q.shape);
      expect(Array.isArray(profile)).toBe(false);
      if (Array.isArray(profile)) throw new Error("tube needs one profile");
      expect(profile.holes).toHaveLength(1);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
        mesh = new THREE.Mesh(g, material);
      mesh.updateMatrixWorld();
      const ray = new THREE.Raycaster(
        new THREE.Vector3(0, -2, q.z - q.shape.d / 24),
        new THREE.Vector3(0, 1, 0)
      );
      expect(ray.intersectObject(mesh)).toHaveLength(0);
      g.dispose();
      material.dispose();
      f.dispose();
    }
  });
  it("draws two upright angle backs separated by exactly 3/8 inch, with no bridging triangles", () => {
    const q = member("2L4X3X3/8"),
      f = new MemberGeometry(),
      geometry = f.piece(q)!;
    const profiles = sectionProfile(q.size, q.shape);
    expect(Array.isArray(profiles) && profiles.length).toBe(2);
    const positions = geometry.getAttribute("position"),
      gap = 0.375 / 12;
    for (let i = 0; i < positions.count; i += 3) {
      const xs = [
        positions.getX(i),
        positions.getX(i + 1),
        positions.getX(i + 2),
      ];
      expect(
        xs.every(x => x <= -gap / 2 + 1e-7) ||
          xs.every(x => x >= gap / 2 - 1e-7)
      ).toBe(true);
    }
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
      mesh = new THREE.Mesh(geometry, material);
    mesh.updateMatrixWorld();
    expect(
      new THREE.Raycaster(
        new THREE.Vector3(0, -2, 9.8),
        new THREE.Vector3(0, 1, 0)
      ).intersectObject(mesh)
    ).toHaveLength(0);
    geometry.dispose();
    material.dispose();
    f.dispose();
  });
  it("round-trips every new section through worker transfers, BVH face-key picking and selection overlays", () => {
    const model = {
      ...base(),
      cols: [],
      pieces: examples.map(([size], i) => member(size, i)),
    };
    const built = buildBatches(model),
      transferred = structuredClone(built, { transfer: buildTransfers(built) });
    const material = new THREE.MeshBasicMaterial(),
      batches = transferred.steel.map(data => ({
        geometry: unpackGeometry(data),
        ranges: data.ranges,
      }));
    const picked = new Set<string>();
    for (const batch of batches) {
      const mesh = new THREE.Mesh(batch.geometry, material);
      mesh.raycast = acceleratedRaycast;
      mesh.updateMatrixWorld();
      const positions = batch.geometry.getAttribute("position"),
        normals = batch.geometry.getAttribute("normal");
      let faceStart = 0;
      for (const range of batch.ranges) {
        const index = faceStart * 3;
        faceStart = range.end;
        // Picking ranges have exclusive triangle ends; overlays separately index vertices.
        const center = new THREE.Vector3()
          .fromBufferAttribute(positions, index)
          .add(new THREE.Vector3().fromBufferAttribute(positions, index + 1))
          .add(new THREE.Vector3().fromBufferAttribute(positions, index + 2))
          .multiplyScalar(1 / 3);
        const normal = new THREE.Vector3().fromBufferAttribute(normals, index);
        const ray = new THREE.Raycaster(
          center.clone().addScaledVector(normal, 0.01),
          normal.clone().negate()
        );
        ray.firstHitOnly = true;
        const hit = ray.intersectObject(mesh)[0];
        expect(hit).toBeDefined();
        expect(keyAtFace(batch.ranges, hit.faceIndex!)).toBe(range.key);
        picked.add(range.key);
      }
    }
    expect(picked.size).toBe(examples.length);
    const overlays = overlayGeometries([...picked], indexMemberRanges(batches));
    expect(overlays.geometries.length).toBeGreaterThan(0);
    overlays.geometries.forEach(g => g.dispose());
    batches.forEach(b => {
      disposeBoundsTree.call(b.geometry);
      b.geometry.dispose();
    });
    material.dispose();
  });
});
