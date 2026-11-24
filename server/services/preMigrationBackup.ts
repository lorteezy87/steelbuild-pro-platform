/**
 * Backup before a schema change (self-hosted start script).
 *
 * The start script applies migrations on every boot. A migration that goes wrong (or a release that has to be
 * rolled back after its migration ran) cannot be undone from the nightly backup alone: everything entered since
 * that backup would be lost. So when, and only when, this boot is about to change the schema, take an off-site
 * backup first and refuse to migrate if it fails.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";
import {
  backupConfig,
  runOffsiteBackup,
  type BackupConfig,
} from "./offsiteBackup";

export type Journal = { entries: { tag: string; when: number }[] };
export type SchemaState =
  /** No migrations table yet: a new database with nothing to protect. */
  { kind: "new" } | { kind: "existing"; lastAppliedAt: number | null };

/** Same rule drizzle-kit uses: a migration is pending when its journal time is after the newest applied one. */
export function pendingMigrations(
  journal: Journal,
  state: SchemaState
): string[] {
  if (state.kind === "new") return journal.entries.map(entry => entry.tag);
  const last = state.lastAppliedAt ?? 0;
  return journal.entries
    .filter(entry => entry.when > last)
    .map(entry => entry.tag);
}

export type Decision =
  | {
      action: "proceed";
      reason:
        | "new-database"
        | "schema-current"
        | "backup-not-configured"
        | "override";
    }
  | { action: "backup"; pending: string[] }
  | { action: "refuse"; message: string };

/** Pure rule; `config` is the result of backupConfig(), or the error it threw. */
export function decide(input: {
  journal: Journal;
  state: SchemaState;
  config: BackupConfig | null | Error;
  override: boolean;
}): Decision {
  if (input.state.kind === "new")
    return { action: "proceed", reason: "new-database" };
  const pending = pendingMigrations(input.journal, input.state);
  if (!pending.length) return { action: "proceed", reason: "schema-current" };
  if (input.config instanceof Error) {
    return input.override
      ? { action: "proceed", reason: "override" }
      : {
          action: "refuse",
          message: `off-site backup settings are invalid (${input.config.message}); not applying ${pending.join(", ")} without a backup`,
        };
  }
  if (!input.config)
    return { action: "proceed", reason: "backup-not-configured" };
  return { action: "backup", pending };
}

export async function readSchemaState(
  connection: mysql.Connection
): Promise<SchemaState> {
  const [tables] = await connection.query<any[]>(
    "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '__drizzle_migrations' LIMIT 1"
  );
  if (!tables.length) return { kind: "new" };
  const [rows] = await connection.query<any[]>(
    "SELECT MAX(created_at) AS last FROM `__drizzle_migrations`"
  );
  const last = rows[0]?.last;
  return {
    kind: "existing",
    lastAppliedAt: last === null || last === undefined ? null : Number(last),
  };
}

async function connectWithRetry(
  databaseUrl: string,
  attempts: number,
  delayMs: number,
  log: (line: string) => void
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await mysql.createConnection({
        uri: databaseUrl,
        connectTimeout: 10_000,
      });
    } catch (error) {
      if (attempt >= attempts) throw error;
      log(
        `[migrate] database not ready; retrying in ${Math.round(delayMs / 1000)}s (${attempt}/${attempts})`
      );
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}

type RunOptions = {
  env?: NodeJS.ProcessEnv;
  journalFile?: string;
  log?: (line: string) => void;
  attempts?: number;
  delayMs?: number;
  /** Test seam. */
  backup?: typeof runOffsiteBackup;
};

/** Returns the process exit code: 0 = go on to migrate, 1 = do not migrate. */
export async function runPreMigrationBackup(
  options: RunOptions = {}
): Promise<number> {
  const env = options.env ?? process.env;
  const log = options.log ?? (line => console.log(line));
  const override = env.MIGRATE_WITHOUT_BACKUP === "true";
  if (!env.DATABASE_URL) {
    log("[migrate] DATABASE_URL is not set");
    return 1;
  }
  const journal = JSON.parse(
    await readFile(
      options.journalFile ?? path.resolve("drizzle/meta/_journal.json"),
      "utf8"
    )
  ) as Journal;
  let config: BackupConfig | null | Error;
  try {
    config = backupConfig(env);
  } catch (error) {
    config = error instanceof Error ? error : new Error(String(error));
  }
  const connection = await connectWithRetry(
    env.DATABASE_URL,
    options.attempts ?? 24,
    options.delayMs ?? 5_000,
    log
  );
  let decision: Decision;
  try {
    decision = decide({
      journal,
      state: await readSchemaState(connection),
      config,
      override,
    });
  } finally {
    await connection.end().catch(() => {});
  }
  if (decision.action === "refuse") {
    log(
      `[migrate] REFUSED: ${decision.message}. Fix the backup settings, or set MIGRATE_WITHOUT_BACKUP=true for this one deploy.`
    );
    return 1;
  }
  if (decision.action === "proceed") {
    log(
      {
        "new-database": "[migrate] new database; no backup needed",
        "schema-current": "[migrate] schema is current; no backup needed",
        "backup-not-configured":
          "[migrate] WARNING: schema changes are pending and off-site backup is not configured; migrating without a backup",
        override:
          "[migrate] WARNING: MIGRATE_WITHOUT_BACKUP=true; migrating without a backup",
      }[decision.reason]
    );
    return 0;
  }
  log(
    `[migrate] schema changes pending (${decision.pending.join(", ")}); taking an off-site backup first`
  );
  try {
    const started = Date.now();
    const result = await (options.backup ?? runOffsiteBackup)(
      config as BackupConfig,
      {
        databaseUrl: env.DATABASE_URL,
        dataDir: path.resolve(env.LOCAL_DATA_DIR || "local-data"),
        appVersion: env.RAILWAY_DEPLOYMENT_ID,
      }
    );
    log(
      `[migrate] pre-migration backup uploaded: ${result.objectKey} (${(result.bytes / 1_048_576).toFixed(1)} MB) in ${Math.round((Date.now() - started) / 1000)}s`
    );
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (override) {
      log(
        `[migrate] WARNING: pre-migration backup failed (${message}); MIGRATE_WITHOUT_BACKUP=true, migrating anyway`
      );
      return 0;
    }
    log(
      `[migrate] REFUSED: pre-migration backup failed (${message}). The schema was not changed. Fix the backup, or set MIGRATE_WITHOUT_BACKUP=true for this one deploy.`
    );
    return 1;
  }
}
