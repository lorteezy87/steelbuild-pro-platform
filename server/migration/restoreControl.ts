import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { controlKey, unseal } from "../control/crypto";
import { backupConfig, listBackups, s3Client } from "../services/offsiteBackup";
import { CONTROL_PREFIX } from "../services/sharedBackup";
import { openArchive, restoreDatabase } from "./importBackup";

/**
 * Rebuild the company registry (the control database) from its off-site backup, into a named schema
 * on the same MySQL server as CONTROL_DATABASE_URL. Never touches the live registry.
 *
 * Drill (default): restore into a scratch schema, prove it, then drop the scratch schema.
 * Recovery (`keep`): leave the restored schema in place; then point CONTROL_DATABASE_URL at it.
 *
 * "Proven" means: the archive decrypts with BACKUP_ENCRYPTION_KEY, the dump matches its checksum,
 * every table has the row count recorded at backup time, and the current control key opens every
 * company's sealed settings. Nothing here prints a database URL, a key or a company setting.
 */
export type RestoreControlOptions = {
  schema: string;
  source: { file: string } | { key: string } | { latest: true };
  keep?: boolean;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
};

export type RestoreControlReport = {
  schema: string;
  kept: boolean;
  backup: string;
  backupCreatedAt: string;
  tables: number;
  rows: number;
  companies: number;
  companiesOpened: number;
  /** Companies whose settings the current control key could not open. */
  companiesNotOpened: string[];
  hosts: number;
  /** The archive carried a control.key file (only when the key was kept on disk, not in a setting). */
  keyFileInBackup: boolean;
};

const SCHEMA = /^[A-Za-z0-9_]{1,64}$/;

export async function restoreControl(
  options: RestoreControlOptions
): Promise<RestoreControlReport> {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => undefined);
  const live = env.CONTROL_DATABASE_URL?.trim();
  if (!live) throw new Error("CONTROL_DATABASE_URL is required");
  if (!SCHEMA.test(options.schema))
    throw new Error(
      "The schema name may use letters, digits and underscores only"
    );
  const target = new URL(live);
  if (target.pathname.slice(1) === options.schema)
    throw new Error("That is the live registry's schema; choose another name");
  target.pathname = `/${options.schema}`;
  const server = new URL(live);
  server.pathname = "/";

  let source: { file: string } | { key: string };
  if ("latest" in options.source) {
    const config = backupConfig(env);
    if (!config) throw new Error("The BACKUP_S3_* settings are required");
    const [newest] = await listBackups(
      s3Client(config),
      config.bucket,
      CONTROL_PREFIX
    );
    if (!newest?.Key)
      throw new Error("No registry backup was found in the bucket");
    source = { key: newest.Key };
  } else source = options.source;

  const root = await mysql.createConnection(server.toString());
  const work = await mkdtemp(path.join(tmpdir(), "sbp-control-restore-"));
  let created = false;
  let restored = false;
  try {
    const [existing] = await root.query<mysql.RowDataPacket[]>(
      "SELECT COUNT(*) AS c FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?",
      [options.schema]
    );
    if (Number(existing[0].c) > 0)
      throw new Error(
        `Schema ${options.schema} already has tables; choose an empty or new name`
      );
    // `options.schema` is validated above, so it is safe as an identifier.
    await root.query(
      `CREATE DATABASE IF NOT EXISTS \`${options.schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
    );
    created = true;
    log("Downloading and opening the registry backup");
    const archive = await openArchive(source, work, env);
    if (archive.manifest.kind && archive.manifest.kind !== "control")
      throw new Error("That archive is a company backup, not the registry");
    log("Restoring and checking row counts");
    await restoreDatabase(target.toString(), archive.sqlFile, archive.manifest);
    const keyFileInBackup = existsSync(
      path.join(path.dirname(archive.sqlFile), "data", "control.key")
    );

    const conn = await mysql.createConnection(target.toString());
    let companies: mysql.RowDataPacket[];
    let hosts: number;
    try {
      [companies] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id, sealedConfig FROM companies ORDER BY id"
      );
      const [h] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS c FROM company_hosts"
      );
      hosts = Number(h[0].c);
    } finally {
      await conn.end().catch(() => undefined);
    }
    const key = controlKey(env);
    const notOpened: string[] = [];
    for (const row of companies)
      try {
        unseal(String(row.sealedConfig), key);
      } catch {
        notOpened.push(String(row.id));
      }
    restored = true;
    const counts = Object.values(archive.manifest.database.rowCounts);
    return {
      schema: options.schema,
      kept: !!options.keep,
      backup: archive.label,
      backupCreatedAt: archive.manifest.createdAt,
      tables: counts.length,
      rows: counts.reduce((a, b) => a + b, 0),
      companies: companies.length,
      companiesOpened: companies.length - notOpened.length,
      companiesNotOpened: notOpened,
      hosts,
      keyFileInBackup,
    };
  } finally {
    // A failed restore never leaves a half-filled schema behind, even in recovery mode.
    if (created && (!options.keep || !restored)) {
      await root
        .query(`DROP DATABASE IF EXISTS \`${options.schema}\``)
        .catch(() => undefined);
      log(`Dropped the schema ${options.schema}`);
    }
    await root.end().catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
}
