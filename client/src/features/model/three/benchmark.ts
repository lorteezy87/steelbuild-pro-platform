/** Opt-in only (not a normal test): pnpm exec tsx client/src/features/model/three/benchmark.ts [--baseline] */
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { acceleratedRaycast } from "three-mesh-bvh";
import { MS, type Model, type MPiece, type MCol } from "../space";
import { MemberGeometry } from "./geometry";
import { indexMemberRanges, overlayGeometries } from "./overlays";
import { benchmarkWorker } from "./benchmarkWorker";
import {
  buildBatches,
  unpackGeometry,
  MAX_BATCH_VERTICES,
  type BuildResult,
} from "./buildBatches";

export function benchmarkModel(): Model {
  const model: Model = {
    pieces: [],
    cols: [],
    levels: [],
    seqs: ["1", "2", "3"],
    groups: 1,
    unplaced: [],
    noElev: [],
  };
  const sizes = ["W12X26", "W18X35", "W24X55", "W30X90"];
  for (let i = 0; i < 2000; i++) {
    const x = (i % 40) * 25,
      y = Math.floor(i / 40) * 8;
    const base = {
      key: `bench/${i}`,
      rid: "bench",
      sid: 1,
      sheet: "S1",
      g: 0,
      lvl: "Roof",
      seq: model.seqs[Math.floor(i / 700)],
      mark: `M${i}`,
    };
    if (i % 10 === 9) {
      const size = sizes[i % 4];
      model.cols.push({
        ...base,
        size,
        xy: [x, y],
        z0: 0,
        z1: 20,
        stub: false,
        tone: "col",
        shape: MS.shape({ k: "beam", size }),
      });
    } else {
      const k = i % 10 >= 7 ? "joist" : "beam",
        size = k === "joist" ? "24K8" : sizes[i % 4];
      model.pieces.push({
        ...base,
        size,
        k,
        pid: String(i),
        rev: 1,
        pg: 1,
        a: [0, 0, 20, 0],
        len: 20,
        st: "ok",
        lb: null,
        tone: "ok",
        p0: [x, y],
        p1: [x + 20, y],
        z: 20,
        noElev: false,
        shape: MS.shape({ k, size }),
      });
    }
  }
  return model;
}
const median = (times: number[]) =>
  [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
const baseline = process.argv.includes("--baseline");
const accelerate = !baseline && !process.argv.includes("--no-bvh");
const legacyOverlays = baseline || process.argv.includes("--legacy-overlays");
const baselinePath =
  process.env.KEYSTONE_BASELINE_GEOMETRY ??
  "/tmp/keystone-perf-before/geometry.ts";
const Factory = baseline
  ? ((await import(baselinePath))
      .MemberGeometry as unknown as typeof MemberGeometry)
  : MemberGeometry;
const model = benchmarkModel();
let result!: BuildResult;
const builds: number[] = [];
for (let i = 0; i < 4; i++) {
  const start = performance.now();
  result = buildBatches(model, { accelerate, factory: new Factory() });
  if (i) builds.push(performance.now() - start);
}
const material = new THREE.MeshStandardMaterial();
const meshes = result.steel.map(data => {
  const mesh = new THREE.Mesh(unpackGeometry(data), material);
  if (accelerate) mesh.raycast = acceleratedRaycast;
  mesh.updateMatrixWorld();
  return mesh;
});
const members: (MPiece | MCol)[] = [...model.pieces, ...model.cols];
const rays = Array.from({ length: 600 }, (_, i) => {
  const q = members[(i * 37) % members.length];
  const center =
    "p0" in q
      ? new THREE.Vector3(
          (q.p0[0] + q.p1[0]) / 2,
          q.p0[1],
          q.z - q.shape.d / 24
        )
      : new THREE.Vector3(...q.xy, 10);
  // Mix hits, misses, and angled rays; identical deterministic rays in both runs.
  if (i % 4 === 0) center.y += 2;
  const eye = center
    .clone()
    .add(
      i % 3 ? new THREE.Vector3(0, 0, 100) : new THREE.Vector3(-70, -70, 100)
    );
  const ray = new THREE.Raycaster(eye, center.sub(eye).normalize());
  ray.firstHitOnly = accelerate;
  return ray;
});
rays.forEach(ray => ray.intersectObjects(meshes, false));
const rayTimes = rays
  .map(ray => {
    const start = performance.now();
    ray.intersectObjects(meshes, false);
    return performance.now() - start;
  })
  .sort((a, b) => a - b);
const selections: Record<string, number> = {};
const memberRanges = indexMemberRanges(
  meshes.map((mesh, i) => ({
    geometry: mesh.geometry,
    ranges: result.steel[i].ranges,
  }))
);
const foundations = new Set(result.foundations);
// The original scene retains the profile templates built at load. Warm the same templates before timing selection.
const selectionFactory = new Factory();
const warmed = new Set<string>();
for (const q of members) {
  const signature = `${q.size}:${JSON.stringify(q.shape)}`;
  if (warmed.has(signature)) continue;
  warmed.add(signature);
  if ("p0" in q) selectionFactory.piece(q)?.dispose();
  else {
    const col = selectionFactory.column(q, foundations.has(q.key));
    col?.steel.dispose();
    col?.bolts?.dispose();
    col?.concrete?.dispose();
  }
}
for (const count of [1, 100, 500]) {
  const times: number[] = [];
  for (let run = 0; run < 4; run++) {
    const factory = selectionFactory,
      parts: THREE.BufferGeometry[] = [];
    let vertices = 0;
    const start = performance.now();
    const flush = () => {
      if (!parts.length) return;
      const geometry = mergeGeometries(parts, false)!;
      parts.forEach(g => g.dispose());
      parts.length = 0;
      vertices = 0;
      new THREE.EdgesGeometry(geometry, 38).dispose();
      geometry.dispose();
    };
    if (!legacyOverlays) {
      const overlay = overlayGeometries(
        members.slice(0, count).map(q => q.key),
        memberRanges
      );
      for (const geometry of overlay.geometries) {
        if (overlay.outlines) new THREE.EdgesGeometry(geometry, 38).dispose();
        geometry.dispose();
      }
    } else
      for (const q of members.slice(0, count)) {
        let geometry: THREE.BufferGeometry | null;
        if ("p0" in q) geometry = factory.piece(q);
        else {
          const col = factory.column(q, foundations.has(q.key));
          col?.bolts?.dispose();
          col?.concrete?.dispose();
          geometry = col?.steel ?? null;
        }
        if (!geometry) continue;
        if (
          vertices + geometry.getAttribute("position").count >
          MAX_BATCH_VERTICES
        )
          flush();
        parts.push(geometry);
        vertices += geometry.getAttribute("position").count;
      }
    flush();
    if (run) times.push(performance.now() - start);
  }
  selections[count] = median(times);
}
selectionFactory.dispose();
const vertices = [...result.steel, ...result.bolts, ...result.concrete].reduce(
  (n, g) => n + g.position.length / 3,
  0
);
const worker = accelerate ? await benchmarkWorker(model) : undefined;
console.log(
  JSON.stringify(
    {
      worker,
      mode: baseline ? "BEFORE" : "AFTER",
      members: members.length,
      vertices,
      triangles: vertices / 3,
      steelVertices: result.steel.reduce(
        (n, g) => n + g.position.length / 3,
        0
      ),
      steelBatches: result.steel.length,
      totalBatches:
        result.steel.length + result.bolts.length + result.concrete.length,
      buildMs: median(builds),
      rayAverageMs: rayTimes.reduce((a, b) => a + b, 0) / rayTimes.length,
      rayP95Ms: rayTimes[Math.ceil(rayTimes.length * 0.95) - 1],
      selectionMs: selections,
    },
    null,
    2
  )
);
meshes.forEach(mesh => {
  mesh.geometry.boundsTree = undefined;
  mesh.geometry.dispose();
});
material.dispose();
