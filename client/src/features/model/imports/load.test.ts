import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchImportFile, parseImport } from "./load";
import type { ParsedImport } from "./types";
class WorkerMock {
  static last: WorkerMock;
  onmessage?: (event: any) => void;
  onerror?: (event: any) => void;
  onmessageerror?: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    WorkerMock.last = this;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
}
const parsed: ParsedImport = {
  batches: [],
  nodes: {},
  pieceBounds: [],
  elements: [],
  meta: {},
};
afterEach(() => vi.unstubAllGlobals());
describe("IFC loader worker lifecycle", () => {
  it("sends file and import id, forwards progress, terminates on transferred completion exactly once", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const file = new Blob(["IFC"]),
      progress = vi.fn();
    const promise = parseImport(
      file,
      "ifc",
      92,
      progress,
      new AbortController().signal
    );
    await Promise.resolve();
    const worker = WorkerMock.last;
    expect(worker.postMessage).toHaveBeenCalledWith({ file, importId: 92 });
    worker.emit({ progress: { stage: "indexing", percent: 25 } });
    expect(progress).toHaveBeenCalledWith({ stage: "indexing", percent: 25 });
    worker.emit({ result: parsed });
    expect(await promise).toBe(parsed);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    worker.emit({ progress: { stage: "indexing", percent: 100 } });
    worker.emit({ result: parsed });
    expect(progress).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("terminates on cancellation and ignores queued late progress/results", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const controller = new AbortController(),
      progress = vi.fn(),
      promise = parseImport(new Blob(), "ifc", 1, progress, controller.signal);
    await Promise.resolve();
    const worker = WorkerMock.last;
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    worker.emit({ progress: { stage: "indexing", percent: 90 } });
    worker.emit({ result: parsed });
    expect(progress).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("reports worker parse and transfer failures and releases resources", async () => {
    vi.stubGlobal("Worker", WorkerMock);
    const signal = new AbortController().signal;
    const p = parseImport(new Blob(), "ifc", 1, vi.fn(), signal);
    await Promise.resolve();
    WorkerMock.last.emit({ error: "No renderable geometry" });
    await expect(p).rejects.toThrow(/geometry/);
    expect(WorkerMock.last.terminate).toHaveBeenCalledTimes(1);
    const transfer = parseImport(new Blob(), "ifc", 2, vi.fn(), signal);
    await Promise.resolve();
    WorkerMock.last.onmessageerror?.();
    await expect(transfer).rejects.toThrow(/transferred/);
    expect(WorkerMock.last.terminate).toHaveBeenCalledTimes(1);
  });
  it("fails clearly if this browser cannot construct a worker", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("CSP");
        }
      }
    );
    await expect(
      parseImport(new Blob(), "ifc", 1, vi.fn(), new AbortController().signal)
    ).rejects.toThrow(/Allow workers/);
  });
});
describe("authenticated import downloads", () => {
  it("uses only the same-origin authenticated route and forwards cancellation", async () => {
    const blob = new Blob(["fixture"]),
      fetchMock = vi.fn(async () => ({ ok: true, blob: async () => blob }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    expect(await fetchImportFile(12, signal)).toBe(blob);
    expect(fetchMock).toHaveBeenCalledWith("/api/model-imports/12/file", {
      credentials: "same-origin",
      signal,
    });
  });
  it("limits server error text and does not parse an unsuccessful response as model data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        text: async () => "Forbidden",
      }))
    );
    await expect(
      fetchImportFile(12, new AbortController().signal)
    ).rejects.toThrow("Forbidden");
  });
});
