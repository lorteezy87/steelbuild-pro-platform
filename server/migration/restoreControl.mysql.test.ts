import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeControlPool,
  ensureControlSchema,
  insertCompany,
} from "../control/store";
import { createArchive } from "../services/offsiteBackup";
import { restoreControl } from "./restoreControl";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const run = randomBytes(3).toString("hex");
const live = `sbpctlrst${run}`;
const drill = `sbpctldrill${run}`;

describe.skipIf(!enabled)("rebuilding the registry from its backup", () => {
  const saved = { ...process.env };
  const backupKey = randomBytes(32);
  let work: string;
  let archive: string;
  let root: mysql.Connection;

  const schemaExists = async (name: string) =>
    (
      await root.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS c FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
        [name]
      )
    )[0][0].c > 0;

  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), "sbp-ctl-restore-test-"));
    Object.assign(process.env, {
      CONTROL_DATABASE_URL: `${admin}/${live}`,
      CONTROL_SECRET_KEY: randomBytes(24).toString("hex"),
      BACKUP_ENCRYPTION_KEY: backupKey.toString("base64"),
    });
    root = await mysql.createConnection(admin);
    await ensureControlSchema();
    for (const id of ["acme", "beta"])
      await insertCompany({
        id: `${id}${run}`,
        name: id,
        storageRoot: `/data/${id}`,
        config: { databaseUrl: `${admin}/${id}`, env: {} },
        plan: "pro",
        subscriptionStatus: "active",
        hosts: [`${id}${run}.example.test`],
      } as Parameters<typeof insertCompany>[0]);
    const dataDir = path.join(work, "private");
    await (
      await import("node:fs/promises")
    ).mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, "control.key"), "x".repeat(40));
    ({ archive } = await createArchive({
      databaseUrl: `${admin}/${live}`,
      dataDir,
      key: backupKey,
      workDir: work,
      kind: "control",
    }));
  });

  afterAll(async () => {
    await closeControlPool();
    for (const s of [live, drill])
      await root.query(`DROP DATABASE IF EXISTS \`${s}\``);
    await root.end();
    await rm(work, { recursive: true, force: true });
    process.env = saved;
  });

  it("drill: restores, proves every company opens, then drops the scratch schema", async () => {
    const report = await restoreControl({
      schema: drill,
      source: { file: archive },
    });
    expect(report).toMatchObject({
      companies: 2,
      companiesOpened: 2,
      companiesNotOpened: [],
      hosts: 2,
      keyFileInBackup: true,
      kept: false,
    });
    expect(report.rows).toBeGreaterThanOrEqual(4);
    expect(await schemaExists(drill)).toBe(false);
  });

  it("recovery: keeps the schema; a wrong control key is reported per company", async () => {
    const report = await restoreControl({
      schema: drill,
      source: { file: archive },
      keep: true,
      env: {
        ...process.env,
        CONTROL_SECRET_KEY: randomBytes(24).toString("hex"),
      },
    });
    expect(report.companiesNotOpened).toHaveLength(2);
    expect(await schemaExists(drill)).toBe(true);
    await expect(
      restoreControl({ schema: drill, source: { file: archive } })
    ).rejects.toThrow("already has tables");
    await root.query(`DROP DATABASE \`${drill}\``);
  });

  it("refuses the live schema and a wrong backup key, leaving nothing behind", async () => {
    await expect(
      restoreControl({ schema: live, source: { file: archive } })
    ).rejects.toThrow("live registry");
    await expect(
      restoreControl({
        schema: drill,
        source: { file: archive },
        keep: true,
        env: {
          ...process.env,
          BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        },
      })
    ).rejects.toThrow("could not be decrypted");
    expect(await schemaExists(drill)).toBe(false);
  });
});
