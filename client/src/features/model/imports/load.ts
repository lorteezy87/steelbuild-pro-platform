import type { ImportFormat } from "@shared/modelImport";
import type { IfcWorkerResponse, ImportProgress, ParsedImport } from "./types";
import { ImportGeometryCache, ImportParseGate } from "./lifecycle";
export { parsedCacheKey } from "./lifecycle";

const cache = new ImportGeometryCache(),
  gate = new ImportParseGate();
export const cachedImport = (row: { id: number; sha256: string }) =>
  cache.get(row);
export const cacheImport = (
  row: { id: number; sha256: string },
  parsed: ParsedImport
) => cache.put(row, parsed);
export const importCacheScope = () => cache.scope();
export const forgetImport = (id: number) => cache.forget(id);
export const parseImport = (
  file: Blob,
  format: ImportFormat,
  id: number,
  progress: (p: ImportProgress) => void,
  signal: AbortSignal
): Promise<ParsedImport> =>
  gate.run(signal, () => parseFile(file, format, id, progress, signal));
async function parseFile(
  file: Blob,
  format: ImportFormat,
  id: number,
  progress: (p: ImportProgress) => void,
  signal: AbortSignal
): Promise<ParsedImport> {
  if (signal.aborted) throw new DOMException("Loading cancelled", "AbortError");
  if (format === "glb") {
    progress({ stage: "reading", percent: 0 });
    const { parseGlb } = await import("./glb");
    return parseGlb(file, id, signal);
  }
  // Neither web-ifc nor its WASM is imported into the page bundle. No main-thread parsing fallback.
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./ifc.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      return reject(
        new Error(
          "This browser could not start the IFC reader worker. Allow workers or use another browser."
        )
      );
    }
    let settled = false;
    const finish = (result?: ParsedImport, error?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", abort);
      worker.terminate();
      if (result) resolve(result);
      else reject(error ?? new Error("IFC could not be read"));
    };
    const abort = () =>
      finish(undefined, new DOMException("Loading cancelled", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<IfcWorkerResponse>) => {
      if (settled) return;
      if ("progress" in event.data) progress(event.data.progress);
      else if ("result" in event.data) finish(event.data.result);
      else finish(undefined, new Error(event.data.error));
    };
    worker.onerror = e => {
      e.preventDefault();
      finish(
        undefined,
        new Error(
          "The IFC reader stopped. The file may be damaged or too large for this device."
        )
      );
    };
    worker.onmessageerror = () =>
      finish(
        undefined,
        new Error("IFC geometry could not be transferred from the reader.")
      );
    try {
      worker.postMessage({ file, importId: id });
    } catch (e) {
      finish(
        undefined,
        e instanceof Error
          ? e
          : new Error("IFC file could not be sent to the reader.")
      );
    }
    if (signal.aborted) abort();
  });
}
export async function fetchImportFile(
  id: number,
  signal: AbortSignal
): Promise<Blob> {
  const response = await fetch(`/api/model-imports/${id}/file`, {
    credentials: "same-origin",
    signal,
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      message.slice(0, 500) ||
        `Model file could not be opened (${response.status}).`
    );
  }
  return response.blob();
}
