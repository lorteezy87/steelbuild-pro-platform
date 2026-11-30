import { describe, expect, it, vi } from "vitest";
import { checkOnce, type TargetResult } from "./sharedBackup";
import type { BackupConfig } from "./offsiteBackup";

const config = {} as BackupConfig;
const done: TargetResult[] = [
  { id: "acme", newestAt: 1, uploaded: "x", error: null },
];
const seen: TargetResult[] = [
  { id: "acme", newestAt: 1, uploaded: null, error: null },
];

describe("scheduled backup check with more than one process", () => {
  it("uploads when this process gets the lock", async () => {
    const run = vi.fn(async () => done);
    const lock = vi.fn(async (_name: string, work: () => Promise<unknown>) => ({
      held: true as const,
      value: await work(),
    }));
    expect(
      await checkOnce(config, { run, lock: lock as never, locking: true })
    ).toBe(done);
    expect(lock).toHaveBeenCalledWith("backup", expect.any(Function));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][1]).not.toHaveProperty("observe");
  });
  it("only looks at archive ages when another process holds the lock", async () => {
    const run = vi.fn(
      async (_c: BackupConfig, options?: { observe?: boolean }) =>
        options?.observe ? seen : done
    );
    const lock = vi.fn(async () => ({ held: false as const }));
    expect(
      await checkOnce(config, {
        run: run as never,
        lock: lock as never,
        locking: true,
      })
    ).toBe(seen);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][1]).toEqual({ observe: true });
  });
  it("runs directly when there is no control database to lock in", async () => {
    const run = vi.fn(async () => done);
    const lock = vi.fn();
    expect(
      await checkOnce(config, { run, lock: lock as never, locking: false })
    ).toBe(done);
    expect(lock).not.toHaveBeenCalled();
  });
});
