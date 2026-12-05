import { describe, expect, it } from "vitest";
import type { ImportReport } from "./importBackup";
import { drillCopyId, runRestoreDrill, type DrillDeps } from "./restoreDrill";

const T0 = Date.parse("2026-12-05T15:00:00Z");
const report = (over: Partial<ImportReport> = {}): ImportReport => ({
  companyId: "x",
  mode: "created",
  backupCreatedAt: "2026-12-05T09:00:00Z",
  tables: 98,
  rows: 18_037,
  files: { copied: 1229, bytes: 644_600_000, skipped: [] },
  filesIn: "bucket",
  admin: { userId: 1, email: "ops@example.com" },
  needInvitation: [],
  counts: {},
  ...over,
});

/** A fake server whose clock moves only when a step takes time. */
function server(over: Partial<DrillDeps> & { restoreMinutes?: number } = {}) {
  let clock = T0;
  const calls: string[] = [];
  const deps: DrillDeps = {
    restore: async id => {
      calls.push(`restore ${id}`);
      clock += (over.restoreMinutes ?? 12) * 60_000;
      return report();
    },
    suspend: async id => void calls.push(`suspend ${id}`),
    orphanRows: async id => {
      calls.push(`orphans ${id}`);
      clock += 30_000;
      return 0;
    },
    remove: async id => {
      calls.push(`remove ${id}`);
      clock += 60_000;
      return { deleted: true, blockers: [] };
    },
    expectBucket: true,
    now: () => clock,
    ...over,
  };
  return { deps, calls };
}

describe("timed restore drill", () => {
  it("restores into a separate suspended copy, checks it, removes it, and passes on target", async () => {
    const { deps, calls } = server();
    const r = await runRestoreDrill("fmsteel", {}, deps);
    expect(r.copy).toBe("fmsteel-drill-202612051500");
    expect(calls).toEqual([
      `restore ${r.copy}`,
      `suspend ${r.copy}`,
      `orphans ${r.copy}`,
      `remove ${r.copy}`,
    ]);
    expect(r.recoveryPoint).toEqual({
      hoursOld: 6,
      targetHours: 26,
      met: true,
    });
    // 12 minutes restoring plus 30 s of checks; cleanup is not part of a real recovery.
    expect(r.recoveryTime).toEqual({
      minutes: 12.5,
      targetMinutes: 240,
      met: true,
    });
    expect(r.phases).toEqual({
      restoreSeconds: 720,
      checksSeconds: 30,
      cleanupSeconds: 60,
    });
    expect(r.restored).toMatchObject({
      rows: 18_037,
      files: 1229,
      filesIn: "bucket",
    });
    expect(r).toMatchObject({
      removed: true,
      kept: false,
      passed: true,
      problems: [],
    });
  });

  it("fails when the backup is older than the recovery point target, or the restore runs long", async () => {
    const { deps } = server({
      restoreMinutes: 300,
      restore: async () => report({ backupCreatedAt: "2026-12-03T15:00:00Z" }),
    });
    const slow = server({ restoreMinutes: 300 });
    const old = await runRestoreDrill("fmsteel", {}, deps);
    expect(old.recoveryPoint).toMatchObject({ hoursOld: 48, met: false });
    expect(old.passed).toBe(false);
    const long = await runRestoreDrill("fmsteel", {}, slow.deps);
    expect(long.recoveryTime).toMatchObject({ minutes: 300.5, met: false });
    expect(long.problems.join()).toMatch(
      /took 300.5 minutes; the target is 240/
    );
  });

  it("fails when files land on the server's disk, files are missing, or links are broken", async () => {
    const { deps } = server({
      restore: async () =>
        report({
          filesIn: "disk",
          files: {
            copied: 1227,
            bytes: 1,
            skipped: ["drawings/1/a.pdf", "drawings/1/b.pdf"],
          },
        }),
      orphanRows: async () => 3,
    });
    const r = await runRestoreDrill("fmsteel", {}, deps);
    expect(r.passed).toBe(false);
    expect(r.problems).toEqual([
      expect.stringMatching(/2 file\(s\) in the backup were not restored/),
      expect.stringMatching(/server's disk, not object storage/),
      expect.stringMatching(/3 row\(s\) in the restored copy/),
    ]);
  });

  it("reports a failed restore and leaves nothing to clean up", async () => {
    const { deps, calls } = server({
      restore: async () => {
        throw new Error(
          "The database dump does not match the backup's checksum"
        );
      },
    });
    const r = await runRestoreDrill("fmsteel", {}, deps);
    expect(calls).toEqual([]);
    expect(r).toMatchObject({ restored: null, removed: false, passed: false });
    expect(r.problems[0]).toMatch(/checksum/);
  });

  it("keeps the copy suspended when asked, and says when it could not be removed", async () => {
    const kept = server();
    const r = await runRestoreDrill("fmsteel", { keep: true }, kept.deps);
    expect(kept.calls.some(c => c.startsWith("remove"))).toBe(false);
    expect(r).toMatchObject({ kept: true, removed: false, passed: true });
    const stuck = server({
      remove: async () => ({ deleted: false, blockers: ["live subscription"] }),
    });
    const s = await runRestoreDrill("fmsteel", {}, stuck.deps);
    expect(s.problems.join()).toMatch(/not removed: live subscription/);
  });

  it("names the copy within the company ID limit", () => {
    const id = drillCopyId(
      "a-very-long-company-name-for-testing",
      new Date(T0)
    );
    expect(id.length).toBeLessThanOrEqual(40);
    expect(id).toMatch(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/);
  });

  it("says loudly when the copy could not be suspended, and retries once first", async () => {
    let tries = 0;
    const once = server({
      suspend: async () => {
        if (++tries === 1) throw new Error("control database busy");
      },
    });
    expect((await runRestoreDrill("fmsteel", {}, once.deps)).passed).toBe(true);
    const never = server({
      suspend: async () => {
        throw new Error("control database down");
      },
      remove: async () => ({ deleted: false, blockers: ["not suspended"] }),
    });
    const r = await runRestoreDrill("fmsteel", {}, never.deps);
    expect(r.passed).toBe(false);
    expect(r.problems[0]).toMatch(
      /^URGENT: the drill copy fmsteel-drill-\d+ could not be suspended .* node dist\/control.js suspend/
    );
  });
});
