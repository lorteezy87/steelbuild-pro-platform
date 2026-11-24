import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { ImportBatch, ParsedImport } from "./types";
import type { Bounds, IndirectBVH } from "../three/buildBatches";
import type { FaceRange } from "../three/picking";

export const IMPORT_BATCH_VERTICES = 90_000;
const boxData = (box: THREE.Box3): Bounds => ({
  min: box.min.toArray(),
  max: box.max.toArray(),
});
type Pending = {
  color: ImportBatch["color"];
  positions: Float32Array[];
  normals: Float32Array[];
  ranges: FaceRange[];
  count: number;
};
/** CPU-only builder used inside the IFC worker. Bounded batches preserve stable original face indices. */
export class ImportBatchBuilder {
  batches: ImportBatch[] = [];
  bounds = new Map<string, THREE.Box3>();
  triangles = 0;
  meshes = 0;
  private pending = new Map<string, Pending>();
  add(
    key: string,
    positions: Float32Array,
    normals: Float32Array,
    color: ImportBatch["color"]
  ) {
    if (
      !positions.length ||
      positions.length % 9 ||
      normals.length !== positions.length
    )
      throw new Error("Damaged mesh geometry");
    const colorKey = color.map(c => Math.round(c * 255)).join(":");
    let bucket = this.pending.get(colorKey);
    if (!bucket) {
      bucket = { color, positions: [], normals: [], ranges: [], count: 0 };
      this.pending.set(colorKey, bucket);
    }
    this.meshes++;
    this.triangles += positions.length / 9;
    let box = this.bounds.get(key);
    if (!box) {
      box = new THREE.Box3();
      this.bounds.set(key, box);
    }
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.length; i += 3) {
      if (
        ![positions[i], positions[i + 1], positions[i + 2]].every(
          Number.isFinite
        )
      )
        throw new Error("Damaged mesh coordinates");
      box.expandByPoint(point.fromArray(positions, i));
    }
    for (let offset = 0; offset < positions.length; ) {
      const n = Math.min(
        positions.length - offset,
        (IMPORT_BATCH_VERTICES - bucket.count) * 3
      );
      bucket.positions.push(positions.slice(offset, offset + n));
      bucket.normals.push(normals.slice(offset, offset + n));
      bucket.count += n / 3;
      bucket.ranges.push({ key, end: bucket.count / 3 });
      offset += n;
      if (bucket.count >= IMPORT_BATCH_VERTICES) this.flush(bucket);
    }
  }
  private flush(bucket: Pending) {
    if (!bucket.count) return;
    const position = new Float32Array(bucket.count * 3),
      normal = new Float32Array(bucket.count * 3);
    let offset = 0;
    bucket.positions.forEach((p, i) => {
      position.set(p, offset);
      normal.set(bucket.normals[i], offset);
      offset += p.length;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const tree = new MeshBVH(g, { indirect: true });
    this.batches.push({
      position,
      normal,
      uv: new Float32Array(0),
      color: bucket.color,
      ranges: bucket.ranges,
      bounds: boxData(g.boundingBox!),
      sphere: {
        center: g.boundingSphere!.center.toArray(),
        radius: g.boundingSphere!.radius,
      },
      bvh: MeshBVH.serialize(tree, {
        cloneBuffers: false,
      }) as unknown as IndirectBVH,
    });
    g.dispose();
    bucket.positions = [];
    bucket.normals = [];
    bucket.ranges = [];
    bucket.count = 0;
  }
  finish() {
    this.pending.forEach(bucket => this.flush(bucket));
    this.pending.clear();
    return this.batches;
  }
  pieceBounds(): [string, Bounds][] {
    return [...this.bounds].map(([key, box]) => [key, boxData(box)]);
  }
}
export function importTransfers(result: ParsedImport): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const batch of result.batches) {
    for (const attr of [batch.position, batch.normal, batch.uv])
      buffers.add(attr.buffer as ArrayBuffer);
    if (batch.bvh) {
      batch.bvh.roots.forEach(root => buffers.add(root));
      buffers.add(batch.bvh.indirectBuffer.buffer as ArrayBuffer);
    }
  }
  return [...buffers];
}
