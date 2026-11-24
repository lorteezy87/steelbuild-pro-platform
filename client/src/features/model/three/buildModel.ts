import {
  buildBatches,
  type BuildInput,
  type BuildResult,
} from "./buildBatches";
import type { BuildResponse } from "./buildWorker";

/** A cancelled generation never commits geometry; workers are bounded to one per mounted viewer. */
export function startModelBuild(
  model: BuildInput,
  ready: (result: BuildResult) => void,
  failed: () => void,
  createWorker = () =>
    new Worker(new URL("./buildWorker.ts", import.meta.url), { type: "module" })
): () => void {
  let cancelled = false;
  let settled = false;
  let worker: Worker | null = null;
  const release = () => {
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = null;
    }
  };
  const fallback = () => {
    if (cancelled || settled) return;
    release();
    settled = true;
    let result: BuildResult;
    try {
      result = buildBatches(model);
    } catch {
      failed();
      return;
    }
    if (!cancelled) ready(result);
  };
  try {
    worker = createWorker();
    worker.onmessage = (event: MessageEvent<BuildResponse>) => {
      if (cancelled || settled) return;
      if ("error" in event.data) {
        fallback();
        return;
      }
      const result = event.data.result;
      settled = true;
      release();
      ready(result);
    };
    worker.onerror = event => {
      event.preventDefault();
      fallback();
    };
    worker.onmessageerror = fallback;
    // Plain MS.build member data only: no React objects or runtime space/domain imports.
    worker.postMessage({ pieces: model.pieces, cols: model.cols });
  } catch {
    fallback();
  }
  return () => {
    cancelled = true;
    release();
  };
}
