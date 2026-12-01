import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshBVH, type SerializedBVH } from "three-mesh-bvh";
import type { Model, MPiece, MCol, Tone } from "../space";
import { MemberGeometry } from "./geometry";
import type { FaceRange } from "./picking";

export const MAX_BATCH_VERTICES = 120_000;
export type Bounds = {
  min: [number, number, number];
  max: [number, number, number];
};
// 0.9.1's declarations omit indirectBuffer and the nullable index used by non-indexed trees.
export type IndirectBVH = Omit<SerializedBVH, "index"> & {
  index: null;
  indirectBuffer: Uint16Array | Uint32Array;
};
export type GeometryData = {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  bounds: Bounds;
  sphere: { center: [number, number, number]; radius: number };
  bvh?: IndirectBVH;
};
export type SteelBatch = GeometryData & {
  tone: Tone;
  sequence: string;
  ranges: FaceRange[];
};
/** Line pairs (LineSegments) outlining the steel: flange, web, plate and tube corners. */
export type EdgeBatch = { position: Float32Array; scale: Float32Array };
export type BuildResult = {
  steel: SteelBatch[];
  bolts: GeometryData[];
  concrete: GeometryData[];
  edges: EdgeBatch[];
  bounds: Bounds;
  pieceBounds: [string, Bounds][];
  foundations: string[];
  buildMs: number;
};
export type BuildInput = Pick<Model, "pieces" | "cols">;
const boxData = (box: THREE.Box3): Bounds => ({
  min: box.min.toArray(),
  max: box.max.toArray(),
});
export const readBounds = (data: Bounds) =>
  new THREE.Box3(
    new THREE.Vector3(...data.min),
    new THREE.Vector3(...data.max)
  );

function pack(
  geometry: THREE.BufferGeometry,
  accelerate: boolean
): GeometryData {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const result: GeometryData = {
    position: geometry.getAttribute("position").array as Float32Array,
    normal: geometry.getAttribute("normal").array as Float32Array,
    uv: geometry.getAttribute("uv").array as Float32Array,
    bounds: boxData(geometry.boundingBox!),
    sphere: {
      center: geometry.boundingSphere!.center.toArray(),
      radius: geometry.boundingSphere!.radius,
    },
  };
  if (accelerate) {
    const tree = new MeshBVH(geometry, { indirect: true });
    result.bvh = MeshBVH.serialize(tree, {
      cloneBuffers: false,
    }) as unknown as IndirectBVH;
  }
  geometry.dispose();
  return result;
}

/** Pure CPU build: imports no space/domain runtime, DOM, React, or GPU resources. */
export function buildBatches(
  model: BuildInput,
  options: { accelerate?: boolean; factory?: MemberGeometry } = {}
): BuildResult {
  const start = performance.now();
  const factory = options.factory ?? new MemberGeometry();
  const bounds = new THREE.Box3();
  const result: BuildResult = {
    steel: [],
    bolts: [],
    concrete: [],
    edges: [],
    bounds: boxData(bounds),
    pieceBounds: [],
    foundations: [],
    buildMs: 0,
  };
  type Pending = {
    tone: Tone;
    sequence: string;
    parts: THREE.BufferGeometry[];
    ranges: FaceRange[];
    vertices: number;
  };
  const pending = new Map<string, Pending>();
  const bolts: THREE.BufferGeometry[] = [],
    concrete: THREE.BufferGeometry[] = [],
    edges: THREE.BufferGeometry[] = [];
  const flush = (bucket: Pending) => {
    if (!bucket.parts.length) return;
    const geometry = mergeGeometries(bucket.parts, false);
    bucket.parts.forEach(g => g.dispose());
    if (!geometry) throw new Error("Steel render batch could not be combined");
    result.steel.push({
      ...pack(geometry, options.accelerate !== false),
      tone: bucket.tone,
      sequence: bucket.sequence,
      ranges: bucket.ranges,
    });
    bucket.parts = [];
    bucket.ranges = [];
    bucket.vertices = 0;
  };
  const add = (q: MPiece | MCol, geometry: THREE.BufferGeometry) => {
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!);
    result.pieceBounds.push([q.key, boxData(geometry.boundingBox!)]);
    const key = `${q.tone}:${q.seq}`;
    let bucket = pending.get(key);
    if (!bucket) {
      bucket = {
        tone: q.tone,
        sequence: q.seq,
        parts: [],
        ranges: [],
        vertices: 0,
      };
      pending.set(key, bucket);
    }
    const count = geometry.getAttribute("position").count;
    if (bucket.vertices + count > MAX_BATCH_VERTICES) flush(bucket);
    bucket.parts.push(geometry);
    bucket.vertices += count;
    bucket.ranges.push({ end: bucket.vertices / 3, key: q.key });
  };
  const staticBatches = (
    parts: THREE.BufferGeometry[],
    target: GeometryData[]
  ) => {
    let group: THREE.BufferGeometry[] = [],
      vertices = 0;
    const finish = () => {
      if (!group.length) return;
      const geometry = mergeGeometries(group, false);
      group.forEach(g => g.dispose());
      if (!geometry)
        throw new Error("Static render batch could not be combined");
      target.push(pack(geometry, false));
      group = [];
      vertices = 0;
    };
    for (const geometry of parts) {
      const count = geometry.getAttribute("position").count;
      if (vertices + count > MAX_BATCH_VERTICES) finish();
      group.push(geometry);
      vertices += count;
    }
    finish();
  };
  try {
    const lowest = new Map<string, number>();
    for (const q of model.cols) {
      const key = q.xy.map(v => v.toFixed(2)).join(",");
      lowest.set(key, Math.min(lowest.get(key) ?? Infinity, q.z0));
    }
    for (const q of model.pieces) {
      const geometry = factory.piece(q, edges);
      if (geometry) add(q, geometry);
    }
    for (const q of model.cols) {
      const foundation =
        q.z0 === lowest.get(q.xy.map(v => v.toFixed(2)).join(","));
      if (foundation) result.foundations.push(q.key);
      const parts = factory.column(q, foundation, edges);
      if (!parts) continue;
      add(q, parts.steel);
      if (parts.bolts) bolts.push(parts.bolts);
      if (parts.concrete) concrete.push(parts.concrete);
    }
    pending.forEach(flush);
    staticBatches(bolts, result.bolts);
    staticBatches(concrete, result.concrete);
    bolts.length = concrete.length = 0;
    // Edge lines: copied straight into packed arrays, no merge step (they carry position only).
    let chunk: THREE.BufferGeometry[] = [],
      chunkFloats = 0;
    const finishEdges = () => {
      if (!chunk.length) return;
      const position = new Float32Array(chunkFloats),
        scale = new Float32Array(chunkFloats / 3);
      let at = 0;
      for (const g of chunk) {
        const source = g.getAttribute("position").array as Float32Array;
        position.set(source, at);
        const size = g.getAttribute("edgeScale");
        scale.fill(size ? size.getX(0) : 1, at / 3, (at + source.length) / 3);
        at += source.length;
        g.dispose();
      }
      result.edges.push({ position, scale });
      chunk = [];
      chunkFloats = 0;
    };
    for (const g of edges) {
      const floats = g.getAttribute("position").count * 3;
      if (chunkFloats + floats > MAX_BATCH_VERTICES * 3) finishEdges();
      chunk.push(g);
      chunkFloats += floats;
    }
    finishEdges();
    edges.length = 0;
    if (bounds.isEmpty())
      bounds.set(new THREE.Vector3(-5, -5, -1), new THREE.Vector3(5, 5, 10));
    result.bounds = boxData(bounds);
    result.buildMs = performance.now() - start;
    return result;
  } finally {
    pending.forEach(b => b.parts.forEach(g => g.dispose()));
    edges.forEach(g => g.dispose());
    bolts.forEach(g => g.dispose());
    concrete.forEach(g => g.dispose());
    factory.dispose();
  }
}

/** Wrap transferred buffers and restore the prebuilt indirect tree without a triangle scan/copy. */
export function unpackGeometry(data: GeometryData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(data.position, 3)
  );
  geometry.setAttribute("normal", new THREE.BufferAttribute(data.normal, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(data.uv, 2));
  geometry.boundingBox = readBounds(data.bounds);
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(...data.sphere.center),
    data.sphere.radius
  );
  if (data.bvh)
    geometry.boundsTree = MeshBVH.deserialize(
      data.bvh as unknown as SerializedBVH,
      geometry,
      { setIndex: false }
    );
  return geometry;
}

export function buildTransfers(result: BuildResult): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const data of [...result.steel, ...result.bolts, ...result.concrete]) {
    for (const attribute of [data.position, data.normal, data.uv])
      buffers.add(attribute.buffer as ArrayBuffer);
    if (data.bvh) {
      data.bvh.roots.forEach(root => buffers.add(root));
      buffers.add(data.bvh.indirectBuffer.buffer as ArrayBuffer);
    }
  }
  for (const data of result.edges) {
    buffers.add(data.position.buffer as ArrayBuffer);
    buffers.add(data.scale.buffer as ArrayBuffer);
  }
  return [...buffers];
}
