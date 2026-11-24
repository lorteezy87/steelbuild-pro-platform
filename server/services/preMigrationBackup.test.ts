import { describe, expect, it } from "vitest";
import { decide, pendingMigrations, type Journal } from "./preMigrationBackup";

const journal: Journal = {
  entries: [
    { tag: "0000_a", when: 100 },
    { tag: "0001_b", when: 200 },
    { tag: "0002_c", when: 300 },
  ],
};
const config = {
  endpoint: "https://r2",
  bucket: "b",
  accessKeyId: "k",
  secretAccessKey: "s",
  key: Buffer.alloc(32),
  intervalDays: 1,
  keep: 14,
};

describe("pre-migration backup rule", () => {
  it("lists migrations newer than the last applied one", () => {
    expect(
      pendingMigrations(journal, { kind: "existing", lastAppliedAt: 300 })
    ).toEqual([]);
    expect(
      pendingMigrations(journal, { kind: "existing", lastAppliedAt: 100 })
    ).toEqual(["0001_b", "0002_c"]);
    expect(
      pendingMigrations(journal, { kind: "existing", lastAppliedAt: null })
    ).toEqual(["0000_a", "0001_b", "0002_c"]);
    expect(pendingMigrations(journal, { kind: "new" })).toHaveLength(3);
  });

  it("needs no backup for a new database or a current schema", () => {
    expect(
      decide({ journal, state: { kind: "new" }, config, override: false })
    ).toEqual({ action: "proceed", reason: "new-database" });
    expect(
      decide({
        journal,
        state: { kind: "existing", lastAppliedAt: 300 },
        config,
        override: false,
      })
    ).toEqual({ action: "proceed", reason: "schema-current" });
    // A broken backup setting must not block a boot that changes nothing.
    expect(
      decide({
        journal,
        state: { kind: "existing", lastAppliedAt: 300 },
        config: new Error("bad key"),
        override: false,
      })
    ).toEqual({ action: "proceed", reason: "schema-current" });
  });

  it("backs up first when a schema change is pending", () => {
    expect(
      decide({
        journal,
        state: { kind: "existing", lastAppliedAt: 200 },
        config,
        override: false,
      })
    ).toEqual({ action: "backup", pending: ["0002_c"] });
  });

  it("warns and proceeds when backup was never configured, refuses when it is misconfigured", () => {
    expect(
      decide({
        journal,
        state: { kind: "existing", lastAppliedAt: 200 },
        config: null,
        override: false,
      })
    ).toEqual({ action: "proceed", reason: "backup-not-configured" });
    const refused = decide({
      journal,
      state: { kind: "existing", lastAppliedAt: 200 },
      config: new Error("missing BACKUP_S3_BUCKET"),
      override: false,
    });
    expect(refused).toMatchObject({ action: "refuse" });
    expect((refused as any).message).toContain("0002_c");
    expect(
      decide({
        journal,
        state: { kind: "existing", lastAppliedAt: 200 },
        config: new Error("x"),
        override: true,
      })
    ).toEqual({ action: "proceed", reason: "override" });
  });
});
