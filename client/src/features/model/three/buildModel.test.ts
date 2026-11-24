import { describe, expect, it, vi } from "vitest";
import { startModelBuild } from "./buildModel";
import { buildBatches } from "./buildBatches";
import type { BuildResponse } from "./buildWorker";

const mockWorker = () => {
  const worker = {
    onmessage: null as ((event: MessageEvent<BuildResponse>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    onmessageerror: null as (() => void) | null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
  return { worker, create: () => worker as unknown as Worker };
};
const empty = { pieces: [], cols: [] };
describe("non-blocking model build lifecycle", () => {
  it("posts plain members and commits one result before releasing its worker", () => {
    const { worker, create } = mockWorker(),
      ready = vi.fn(),
      failed = vi.fn();
    const cancel = startModelBuild(empty, ready, failed, create);
    expect(worker.postMessage).toHaveBeenCalledWith(empty);
    expect(ready).not.toHaveBeenCalled();
    const result = buildBatches(empty);
    const callback = worker.onmessage!;
    callback({ data: { result } } as MessageEvent<BuildResponse>);
    callback({ data: { result } } as MessageEvent<BuildResponse>);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledWith(result);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.onmessage).toBeNull();
    expect(failed).not.toHaveBeenCalled();
    cancel();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("discards an in-flight old model after replacement/unmount", () => {
    const old = mockWorker(),
      next = mockWorker(),
      ready = vi.fn(),
      failed = vi.fn();
    const cancel = startModelBuild(empty, ready, failed, old.create);
    const staleCallback = old.worker.onmessage!;
    cancel();
    const cancelNext = startModelBuild(empty, ready, failed, next.create);
    staleCallback({
      data: { result: buildBatches(empty) },
    } as MessageEvent<BuildResponse>);
    expect(ready).not.toHaveBeenCalled();
    expect(old.worker.terminate).toHaveBeenCalledTimes(1);
    next.worker.onmessage!({
      data: { result: buildBatches(empty) },
    } as MessageEvent<BuildResponse>);
    expect(ready).toHaveBeenCalledTimes(1);
    cancelNext();
  });
  it("falls back to the same synchronous builder when Worker construction is unavailable", () => {
    const ready = vi.fn(),
      failed = vi.fn();
    const cancel = startModelBuild(empty, ready, failed, () => {
      throw new Error("Blocked Worker");
    });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(ready.mock.calls[0][0].bounds).toEqual({
      min: [-5, -5, -1],
      max: [5, 5, 10],
    });
    expect(failed).not.toHaveBeenCalled();
    cancel();
  });
  it("releases a failed worker and falls back for script/CSP/transfer errors", () => {
    for (const failure of ["error", "messageerror", "response"] as const) {
      const { worker, create } = mockWorker(),
        ready = vi.fn(),
        failed = vi.fn();
      const cancel = startModelBuild(empty, ready, failed, create);
      if (failure === "error")
        worker.onerror!({ preventDefault: vi.fn() } as unknown as ErrorEvent);
      else if (failure === "messageerror") worker.onmessageerror!();
      else
        worker.onmessage!({
          data: { error: "Build failed" },
        } as MessageEvent<BuildResponse>);
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      expect(ready).toHaveBeenCalledTimes(1);
      expect(failed).not.toHaveBeenCalled();
      cancel();
    }
  });
});
