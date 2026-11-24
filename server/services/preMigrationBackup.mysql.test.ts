import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql, { type Connection } from "mysql2/promise";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runPreMigrationBackup } from "./preMigrationBackup";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)(
  "pre-migration backup against real MySQL",
  () => {
    const name = `keystone_premigrate_test_${Date.now()}`;
    const dir = mkdtempSync(path.join(tmpdir(), "sb-premigrate-"));
    const journalFile = path.join(dir, "_journal.json");
    let admin: Connection;
    let databaseUrl = "";
    const backupEnv = {
      BACKUP_S3_ENDPOINT: "https://example.invalid",
      BACKUP_S3_BUCKET: "b",
      BACKUP_S3_ACCESS_KEY_ID: "k",
      BACKUP_S3_SECRET_ACCESS_KEY: "s",
      BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    };
    const run = async (env: Record<string, string>, backup?: any) => {
      const logs: string[] = [];
      const code = await runPreMigrationBackup({
        env: { DATABASE_URL: databaseUrl, LOCAL_DATA_DIR: dir, ...env },
        journalFile,
        log: line => logs.push(line),
        attempts: 1,
        backup,
      });
      return { code, logs: logs.join("\n") };
    };

    beforeAll(async () => {
      admin = await mysql.createConnection(url!);
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      databaseUrl = uri.toString();
      writeFileSync(
        journalFile,
        JSON.stringify({
          entries: [
            { tag: "0000_a", when: 1000 },
            { tag: "0001_b", when: 2000 },
          ],
        })
      );
    });
    afterAll(async () => {
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
      rmSync(dir, { recursive: true, force: true });
    });

    it("walks a database through new, pending, backed up, failed and current", async () => {
      const calls: any[] = [];
      const ok = async (_config: unknown, options: unknown) => {
        calls.push(options);
        return {
          objectKey: "steelbuild/backup-test.sbbk",
          bytes: 2_097_152,
        } as any;
      };

      // New database: drizzle has not created its table yet.
      expect(await run(backupEnv, ok)).toMatchObject({
        code: 0,
        logs: expect.stringContaining("new database"),
      });
      expect(calls).toHaveLength(0);

      // Same table drizzle-kit creates; one migration applied, one pending.
      await admin.query(
        `CREATE TABLE ${name}.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`
      );
      await admin.query(
        `INSERT INTO ${name}.__drizzle_migrations (hash, created_at) VALUES ('h0', 1000)`
      );

      const backedUp = await run(backupEnv, ok);
      expect(backedUp.code).toBe(0);
      expect(backedUp.logs).toContain("schema changes pending (0001_b)");
      expect(backedUp.logs).toContain(
        "pre-migration backup uploaded: steelbuild/backup-test.sbbk (2.0 MB)"
      );
      expect(calls).toEqual([
        { databaseUrl, dataDir: dir, appVersion: undefined },
      ]);

      const failing = async () => {
        throw new Error("bucket unreachable");
      };
      const refused = await run(backupEnv, failing);
      expect(refused.code).toBe(1);
      expect(refused.logs).toContain(
        "REFUSED: pre-migration backup failed (bucket unreachable). The schema was not changed."
      );
      expect(
        await run({ ...backupEnv, MIGRATE_WITHOUT_BACKUP: "true" }, failing)
      ).toMatchObject({
        code: 0,
        logs: expect.stringContaining("migrating anyway"),
      });

      // No backup configured at all (desktop / plain Docker): warn, do not block.
      expect(await run({}, failing)).toMatchObject({
        code: 0,
        logs: expect.stringContaining("off-site backup is not configured"),
      });

      // After the migration is recorded, boots need no backup.
      await admin.query(
        `INSERT INTO ${name}.__drizzle_migrations (hash, created_at) VALUES ('h1', 2000)`
      );
      const current = await run(backupEnv, failing);
      expect(current).toMatchObject({
        code: 0,
        logs: expect.stringContaining("schema is current"),
      });
    });
  }
);
