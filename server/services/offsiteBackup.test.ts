import { describe, expect, it } from "vitest";
import { backupConfig } from "./offsiteBackup";

const key = Buffer.alloc(32, 7).toString("base64");
const full = {
  BACKUP_S3_ENDPOINT: "https://abc123.r2.cloudflarestorage.com",
  BACKUP_S3_BUCKET: "steelbuild-backups",
  BACKUP_S3_ACCESS_KEY_ID: "id",
  BACKUP_S3_SECRET_ACCESS_KEY: "secret",
  BACKUP_ENCRYPTION_KEY: key,
};

describe("off-site backup configuration", () => {
  it("is disabled when nothing is set", () => {
    expect(backupConfig({})).toBeNull();
  });

  it("parses a complete configuration with weekly defaults", () => {
    const c = backupConfig(full)!;
    expect(c).toMatchObject({
      endpoint: "https://abc123.r2.cloudflarestorage.com",
      bucket: "steelbuild-backups",
      intervalDays: 7,
      keep: 8,
    });
    expect(c.key.length).toBe(32);
  });

  it("refuses a partial configuration instead of silently skipping backups", () => {
    const { BACKUP_S3_BUCKET: _omit, ...partial } = full;
    expect(() => backupConfig(partial)).toThrow(/missing BACKUP_S3_BUCKET/);
  });

  it("requires a 32-byte encryption key", () => {
    expect(() =>
      backupConfig({
        ...full,
        BACKUP_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64"),
      })
    ).toThrow(/32 bytes/);
  });

  it("requires https for remote endpoints", () => {
    expect(() =>
      backupConfig({
        ...full,
        BACKUP_S3_ENDPOINT: "http://abc123.r2.cloudflarestorage.com",
      })
    ).toThrow(/https/);
  });

  it("validates interval and retention", () => {
    expect(() => backupConfig({ ...full, BACKUP_KEEP: "0" })).toThrow();
    expect(() =>
      backupConfig({ ...full, BACKUP_INTERVAL_DAYS: "-1" })
    ).toThrow();
    expect(
      backupConfig({ ...full, BACKUP_INTERVAL_DAYS: "1", BACKUP_KEEP: "14" })
    ).toMatchObject({ intervalDays: 1, keep: 14 });
  });
});

import { backupHealth } from "./offsiteBackup";

describe("off-site backup health shown on /api/ready", () => {
  const DAY = 86_400_000,
    now = Date.UTC(2026, 10, 13);
  const base = {
    configured: true,
    intervalDays: 1,
    checkedAt: now,
    newestAt: now - 3_600_000,
    lastError: null,
  };
  it("is off when not configured and pending before the first check", () => {
    expect(backupHealth({ ...base, configured: false }, now)).toBe("off");
    expect(backupHealth({ ...base, checkedAt: null }, now)).toBe("pending");
  });
  it("is ok with a recent backup", () => {
    expect(backupHealth(base, now)).toBe("ok");
  });
  it("is failed when the last check threw, even with a recent backup", () => {
    expect(backupHealth({ ...base, lastError: "AccessDenied" }, now)).toBe(
      "failed"
    );
  });
  it("is stale when the newest backup is more than a day past due, or there is none", () => {
    expect(backupHealth({ ...base, newestAt: now - 2 * DAY - 1 }, now)).toBe(
      "stale"
    );
    expect(backupHealth({ ...base, newestAt: now - 2 * DAY + 1 }, now)).toBe(
      "ok"
    );
    expect(backupHealth({ ...base, newestAt: null }, now)).toBe("stale");
  });
});
