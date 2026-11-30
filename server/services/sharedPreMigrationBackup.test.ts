import { describe, expect, it, vi } from "vitest";
import type { BackupConfig } from "./offsiteBackup";
import type { BackupTarget, TargetResult } from "./sharedBackup";
import {
  FRESH_MS,
  inParallel,
  protectBeforeMigration,
  type ProtectDeps,
} from "./sharedPreMigrationBackup";

const NOW = 1_800_000_000_000;
const journal = {
  entries: [
    { tag: "0000_start", when: 100 },
    { tag: "0001_more", when: 200 },
  ],
};
const company = { id: "acme", databaseUrl: "mysql://acme@db/sbpacme" };
const target: BackupTarget = {
  id: "acme",
  prefix: "shared/companies/acme/",
  databaseUrl: company.databaseUrl,
  dataDir: "/data/companies/acme",
  kind: "company",
};

function deps(
  extra: Partial<ProtectDeps> = {},
  newestAt: number | null = null
) {
  const calls: string[] = [];
  const backup = vi.fn(
    async (
      _config: BackupConfig,
      _target: BackupTarget,
      options: { force?: boolean; observe?: boolean }
    ): Promise<TargetResult> => {
      calls.push(options.observe ? "look" : "upload");
      return options.observe
        ? { id: "acme", newestAt, uploaded: null, error: null }
        : { id: "acme", newestAt: NOW, uploaded: "acme-now.enc", error: null };
    }
  );
  const all: ProtectDeps = {
    journal,
    config: {} as BackupConfig,
    override: false,
    schemaState: async () => ({ kind: "existing", lastAppliedAt: 100 }),
    target: async () => target,
    backup,
    now: () => NOW,
    ...extra,
  };
  return { all, calls };
}

describe("backup before a schema change on shared hosting", () => {
  it("uploads a backup when a migration is pending on a database with data", async () => {
    const { all, calls } = deps();
    expect(await protectBeforeMigration(company, all)).toBe("uploaded");
    expect(calls).toEqual(["look", "upload"]);
  });

  it("does nothing when the schema is current, or the database is new", async () => {
    const current = deps({
      schemaState: async () => ({ kind: "existing", lastAppliedAt: 200 }),
    });
    expect(await protectBeforeMigration(company, current.all)).toBe(
      "none-needed"
    );
    const fresh = deps({ schemaState: async () => ({ kind: "new" }) });
    expect(await protectBeforeMigration(company, fresh.all)).toBe(
      "none-needed"
    );
    expect([...current.calls, ...fresh.calls]).toEqual([]);
  });

  it("does not upload again when the newest archive is minutes old", async () => {
    const recent = deps({}, NOW - FRESH_MS + 1000);
    expect(await protectBeforeMigration(company, recent.all)).toBe("fresh");
    expect(recent.calls).toEqual(["look"]);
    const old = deps({}, NOW - FRESH_MS - 1000);
    expect(await protectBeforeMigration(company, old.all)).toBe("uploaded");
  });

  it("stops before the schema is touched when the backup fails", async () => {
    const { all } = deps();
    all.backup = async (_c, _t, options) =>
      options.observe
        ? { id: "acme", newestAt: null, uploaded: null, error: null }
        : {
            id: "acme",
            newestAt: null,
            uploaded: null,
            error: "bucket refused the upload",
          };
    await expect(protectBeforeMigration(company, all)).rejects.toThrow(
      /"acme": backup before 0001_more failed \(bucket refused the upload\)\. The schema was not changed/
    );
  });

  it("stops when the bucket cannot even be read, or the company is not in the backup list", async () => {
    const unreadable = deps();
    unreadable.all.backup = async () => ({
      id: "acme",
      newestAt: null,
      uploaded: null,
      error: "access denied",
    });
    await expect(
      protectBeforeMigration(company, unreadable.all)
    ).rejects.toThrow(/access denied/);
    const unlisted = deps({ target: async () => null });
    await expect(protectBeforeMigration(company, unlisted.all)).rejects.toThrow(
      /not in the backup list/
    );
  });

  it("refuses when the backup settings are invalid, unless overridden for one boot", async () => {
    const broken = deps({
      config: new Error("BACKUP_ENCRYPTION_KEY must be 32 bytes"),
    });
    await expect(protectBeforeMigration(company, broken.all)).rejects.toThrow(
      /settings are invalid/
    );
    const overridden = deps({
      config: new Error("BACKUP_ENCRYPTION_KEY must be 32 bytes"),
      override: true,
    });
    expect(await protectBeforeMigration(company, overridden.all)).toBe(
      "override"
    );
  });

  it("goes on with a logged warning when no backup is configured at all", async () => {
    const lines: string[] = [];
    const { all, calls } = deps({
      config: null,
      log: line => lines.push(line),
    });
    expect(await protectBeforeMigration(company, all)).toBe(
      "no-backup-configured"
    );
    expect(lines.join(" ")).toMatch(
      /WARNING: off-site backup is not configured/
    );
    expect(calls).toEqual([]);
  });

  it("with the override set, a failed upload is logged and the boot goes on", async () => {
    const lines: string[] = [];
    const { all } = deps({ override: true, log: line => lines.push(line) });
    all.backup = async (_c, _t, options) =>
      options.observe
        ? { id: "acme", newestAt: null, uploaded: null, error: null }
        : { id: "acme", newestAt: null, uploaded: null, error: "timeout" };
    expect(await protectBeforeMigration(company, all)).toBe("override");
    expect(lines.join(" ")).toMatch(
      /failed \(timeout\); MIGRATE_WITHOUT_BACKUP is set/
    );
  });
});

describe("inParallel", () => {
  it("runs every item, never more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await inParallel([1, 2, 3, 4, 5, 6, 7], 3, async n => {
      peak = Math.max(peak, ++running);
      await new Promise(resolve => setTimeout(resolve, 5));
      running--;
      done.push(n);
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("lets the rest finish, then throws the first failure", async () => {
    const done: number[] = [];
    await expect(
      inParallel([1, 2, 3, 4], 2, async n => {
        if (n === 2) throw new Error("backup failed for 2");
        await new Promise(resolve => setTimeout(resolve, 5));
        done.push(n);
      })
    ).rejects.toThrow("backup failed for 2");
    expect(done.sort()).toEqual([1, 3, 4]);
  });

  it("does nothing with no items", async () => {
    await expect(inParallel([], 3, async () => {})).resolves.toBeUndefined();
  });
});
