import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshBVH, acceleratedRaycast, disposeBoundsTree } from "three-mesh-bvh";
import { keyAtFace } from "./picking";

describe("merged steel picking", () => {
  it("preserves opaque piece and column keys across exclusive face boundaries", () => {
    const ranges = [
      { end: 24, key: "read:0:1/p1" },
      { end: 80, key: "read:0:1/p2" },
      { end: 100, key: "c:C1@0,0@14" },
    ];
    expect(
      [0, 23, 24, 79, 80, 99].map(face => keyAtFace(ranges, face))
    ).toEqual([
      "read:0:1/p1",
      "read:0:1/p1",
      "read:0:1/p2",
      "read:0:1/p2",
      "c:C1@0,0@14",
      "c:C1@0,0@14",
    ]);
  });
  it("clears selection for empty, out-of-range and invalid ray hits", () => {
    expect(keyAtFace([], 0)).toBeNull();
    for (const face of [-1, 24, NaN, Infinity, 0.5])
      expect(keyAtFace([{ end: 24, key: "p1" }], face)).toBeNull();
  });
  it("maps thousands of members without scanning each face or changing piece keys", () => {
    const ranges = Array.from({ length: 10000 }, (_, i) => ({
      end: (i + 1) * 200,
      key: `piece/${i}`,
    }));
    expect(keyAtFace(ranges, 1999999)).toBe("piece/9999");
    expect(keyAtFace(ranges, 960000)).toBe("piece/4800");
  });
  it("preserves original member face ranges after BVH spatial reordering", () => {
    const order = [9, 1, 7, 3, 5, 0, 8, 2, 6, 4];
    const parts = order.map(x =>
      new THREE.BoxGeometry(1, 1, 1).toNonIndexed().translate(x * 3, 0, 0)
    );
    const geometry = mergeGeometries(parts, false)!;
    parts.forEach(g => g.dispose());
    const original = new Float32Array(geometry.getAttribute("position").array);
    const ranges = order.map((x, i) => ({
      key: `opaque/${x}`,
      end: (i + 1) * 12,
    }));
    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.updateMatrixWorld();
    geometry.boundsTree = new MeshBVH(geometry, {
      indirect: true,
      maxLeafTris: 1,
    });
    expect(geometry.index).toBeNull();
    expect(geometry.getAttribute("position").array).toEqual(original);
    const serialized = MeshBVH.serialize(geometry.boundsTree) as unknown as {
      indirectBuffer: Uint16Array;
    };
    expect(Array.from(serialized.indirectBuffer)).not.toEqual(
      Array.from({ length: 120 }, (_, i) => i)
    );
    for (const x of order) {
      const ray = new THREE.Raycaster(
        new THREE.Vector3(x * 3, 0, 5),
        new THREE.Vector3(0, 0, -1)
      );
      const originalHit = ray.intersectObject(mesh)[0];
      mesh.raycast = acceleratedRaycast;
      ray.firstHitOnly = true;
      const hit = ray.intersectObject(mesh)[0];
      expect(hit.distance).toBeCloseTo(originalHit.distance);
      expect(keyAtFace(ranges, hit.faceIndex!)).toBe(`opaque/${x}`);
      expect(Math.floor(hit.face!.a / 3)).toBe(hit.faceIndex);
      mesh.raycast = THREE.Mesh.prototype.raycast;
    }
    disposeBoundsTree.call(geometry);
    geometry.dispose();
    material.dispose();
  });
});
