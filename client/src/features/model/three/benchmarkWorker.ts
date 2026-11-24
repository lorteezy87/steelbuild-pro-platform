import { Worker } from "node:worker_threads";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import * as THREE from "three";
import {
  unpackGeometry,
  readBounds,
  type BuildInput,
  type BuildResult,
} from "./buildBatches";
import { freezeTransform, indexMemberRanges } from "./overlays";

/** CPU/transfer measurement, not a browser/GPU timing. Temporary worker artifacts are removed. */
export async function benchmarkWorker(model: BuildInput) {
  const directory = await mkdtemp(join(tmpdir(), "keystone-worker-bench-"));
  let worker: Worker | null = null;
  try {
    const compilation = await build({
      entryPoints: [
        fileURLToPath(new URL("./buildWorker.ts", import.meta.url)),
      ],
      bundle: true,
      format: "esm",
      platform: "browser",
      metafile: true,
      outfile: join(directory, "worker.mjs"),
    });
    const applicationInputs = Object.keys(compilation.metafile!.inputs).filter(
      path => path.includes("client/")
    );
    if (
      applicationInputs.some(path =>
        /(?:space|domain|Viewer3D|SteelScene)\./.test(path)
      )
    )
      throw new Error("Worker unexpectedly imports application runtime code");
    const wrapper = join(directory, "node-wrapper.mjs");
    await writeFile(
      wrapper,
      `import { parentPort } from 'node:worker_threads';
globalThis.self = { postMessage: (message, transfer) => parentPort.postMessage(message, transfer) };
await import('./worker.mjs');
parentPort.on('message', data => self.onmessage({ data }));
parentPort.postMessage({ ready: true });
`
    );
    const started = performance.now();
    worker = new Worker(new URL(`file://${wrapper}`), { execArgv: [] });
    await new Promise<void>((resolve, reject) => {
      worker!.once("message", () => resolve());
      worker!.once("error", reject);
    });
    const startupMs = performance.now() - started;
    const measurements: {
      mainThreadMs: number;
      workerMs: number;
      roundTripMs: number;
    }[] = [];
    let result!: BuildResult;
    for (let run = 0; run < 4; run++) {
      const start = performance.now();
      let postMs = 0;
      const message = new Promise<{ result: BuildResult }>(
        (resolve, reject) => {
          worker!.once("message", resolve);
          worker!.once("error", reject);
        }
      );
      worker.postMessage({ pieces: model.pieces, cols: model.cols });
      postMs = performance.now() - start;
      result = (await message).result;
      const roundTripMs = performance.now() - start;
      const setupStart = performance.now();
      const material = new THREE.MeshStandardMaterial();
      const meshes = [...result.steel, ...result.bolts, ...result.concrete].map(
        data => freezeTransform(new THREE.Mesh(unpackGeometry(data), material))
      );
      indexMemberRanges(
        result.steel.map((data, i) => ({
          geometry: meshes[i].geometry,
          ranges: data.ranges,
        }))
      );
      new Map(result.pieceBounds.map(([key, box]) => [key, readBounds(box)]));
      readBounds(result.bounds);
      const setupMs = performance.now() - setupStart;
      if (run)
        measurements.push({
          mainThreadMs: postMs + setupMs,
          workerMs: result.buildMs,
          roundTripMs,
        });
      meshes.forEach(mesh => {
        mesh.geometry.boundsTree = undefined;
        mesh.geometry.dispose();
      });
      material.dispose();
    }
    const median = (key: keyof (typeof measurements)[number]) =>
      measurements.map(row => row[key]).sort((a, b) => a - b)[1];
    return {
      mainThreadMs: median("mainThreadMs"),
      workerMs: median("workerMs"),
      roundTripMs: median("roundTripMs"),
      startupMs,
      applicationInputs,
    };
  } finally {
    await worker?.terminate();
    await rm(directory, { recursive: true, force: true });
  }
}
