import * as THREE from "three";
import type { FaceRange } from "./picking";
import { MAX_BATCH_VERTICES } from "./buildBatches";

// 100 mixed members took ~59 ms with a 60k edge budget; 30k keeps bulk selection fill-only.
export const MAX_OUTLINE_VERTICES = 30_000;
export type MemberRange = {
  geometry: THREE.BufferGeometry;
  start: number;
  count: number;
};
export function indexMemberRanges(
  batches: { geometry: THREE.BufferGeometry; ranges: FaceRange[] }[]
): Map<string, MemberRange> {
  const members = new Map<string, MemberRange>();
  for (const { geometry, ranges } of batches) {
    let start = 0;
    for (const range of ranges) {
      const end = range.end * 3;
      members.set(range.key, { geometry, start, count: end - start });
      start = end;
    }
  }
  return members;
}

function copyRanges(ranges: MemberRange[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const count = ranges.reduce((n, range) => n + range.count, 0);
  // UVs are not used by either overlay material. Retain exactly the original positions/normals.
  for (const name of ["position", "normal"]) {
    const data = new Float32Array(count * 3);
    let offset = 0;
    for (const range of ranges) {
      const source = range.geometry.getAttribute(name).array as Float32Array;
      data.set(
        source.subarray(range.start * 3, (range.start + range.count) * 3),
        offset
      );
      offset += range.count * 3;
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** O(selected vertices), no profile/joist rebuild, and only one allocation per attribute/batch. */
export function overlayGeometries(
  keys: string[],
  members: Map<string, MemberRange>
) {
  const geometries: THREE.BufferGeometry[] = [];
  let pending: MemberRange[] = [],
    vertices = 0,
    totalVertices = 0;
  const flush = () => {
    if (pending.length) geometries.push(copyRanges(pending));
    pending = [];
    vertices = 0;
  };
  for (const key of keys) {
    const range = members.get(key);
    if (!range) continue;
    if (vertices + range.count > MAX_BATCH_VERTICES) flush();
    pending.push(range);
    vertices += range.count;
    totalVertices += range.count;
  }
  flush();
  return { geometries, outlines: totalVertices <= MAX_OUTLINE_VERTICES };
}

export function freezeTransform<T extends THREE.Object3D>(object: T): T {
  object.updateMatrix();
  object.matrixAutoUpdate = false;
  return object;
}
