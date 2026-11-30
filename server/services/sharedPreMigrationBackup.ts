import { readFile } from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";
import type { BackupConfig } from "./offsiteBackup";
import {
  decide,
  readSchemaState,
  type Journal,
  type SchemaState,
} from "./preMigrationBackup";
import {
  backupTarget,
  backupTargets,
  sharedBackupConfig,
  type BackupTarget,
  type TargetResult,
} from "./sharedBackup";

/** An archive this recent already holds the data as it is now: a retried boot does not upload again. */
export const FRESH_MS = 15 * 60_000;

export type ProtectDeps = {
  journal: Journal;
  /** sharedBackupConfig(), or the error it threw. */
  config: BackupConfig | null | Error;
  override: boolean;
  schemaState: (databaseUrl: string) => Promise<SchemaState>;
  target: (companyId: string) => Promise<BackupTarget | null>;
  backup: (
    config: BackupConfig,
    target: BackupTarget,
    options: { force?: boolean; observe?: boolean }
  ) => Promise<TargetResult>;
  now?: () => number;
  log?: (line: string) => void;
};

/**
 * Shared hosting, before one company's schema is changed: take an off-site backup of that company
 * if, and only if, a migration is about to be applied to a database that already holds data.
 *
 * A failed backup stops the boot before the schema is touched (the previous version keeps serving).
 * MIGRATE_WITHOUT_BACKUP=true overrides once. With no backup settings at all there is nothing to
 * take, and the boot goes on, as it does for a single-company site.
 */
export async function protectBeforeMigration(
  company: { id: string; databaseUrl: string },
  deps: ProtectDeps
): Promise<
  "none-needed" | "fresh" | "uploaded" | "override" | "no-backup-configured"
> {
  const log = deps.log ?? (() => {});
  const decision = decide({
    journal: deps.journal,
    state: await deps.schemaState(company.databaseUrl),
    config: deps.config,
    override: deps.override,
  });
  if (decision.action === "refuse")
    throw new Error(`"${company.id}": ${decision.message}`);
  if (decision.action === "proceed") {
    if (decision.reason === "override") {
      log(
        `[bootstrap] "${company.id}": MIGRATE_WITHOUT_BACKUP is set; changing the schema without a backup`
      );
      return "override";
    }
    if (decision.reason === "backup-not-configured") {
      log(
        `[bootstrap] "${company.id}": WARNING: off-site backup is not configured; changing the schema without a backup`
      );
      return "no-backup-configured";
    }
    return "none-needed";
  }

  const pending = decision.pending.join(", ");
  const fail = (why: string) => {
    if (deps.override) {
      log(
        `[bootstrap] "${company.id}": backup before ${pending} failed (${why}); MIGRATE_WITHOUT_BACKUP is set, going on`
      );
      return "override" as const;
    }
    throw new Error(
      `"${company.id}": backup before ${pending} failed (${why}). The schema was not changed. Fix the backup, or set MIGRATE_WITHOUT_BACKUP=true for one boot.`
    );
  };
  const config = deps.config as BackupConfig;
  const target = await deps.target(company.id);
  if (!target) return fail("the company is not in the backup list");
  const seen = await deps.backup(config, target, { observe: true });
  if (seen.error) return fail(seen.error);
  const now = (deps.now ?? Date.now)();
  if (seen.newestAt !== null && now - seen.newestAt < FRESH_MS) {
    log(
      `[bootstrap] "${company.id}": newest backup is ${Math.round((now - seen.newestAt) / 60_000)} min old; not uploading again before ${pending}`
    );
    return "fresh";
  }
  log(`[bootstrap] "${company.id}": backing up before ${pending}…`);
  const result = await deps.backup(config, target, { force: true });
  if (result.error || !result.uploaded)
    return fail(result.error ?? "nothing was uploaded");
  log(`[bootstrap] "${company.id}": backup uploaded (${result.uploaded})`);
  return "uploaded";
}

/** The real dependencies, read once per boot. */
export async function protectDeps(
  env: NodeJS.ProcessEnv = process.env,
  log: (line: string) => void = line => console.log(line)
): Promise<ProtectDeps> {
  let config: BackupConfig | null | Error;
  try {
    config = sharedBackupConfig(env);
  } catch (error) {
    config = error instanceof Error ? error : new Error(String(error));
  }
  const journal = JSON.parse(
    await readFile(path.resolve("drizzle/meta/_journal.json"), "utf8")
  ) as Journal;
  let targets: BackupTarget[] | null = null;
  return {
    journal,
    config,
    override: env.MIGRATE_WITHOUT_BACKUP === "true",
    schemaState: async databaseUrl => {
      const connection = await mysql.createConnection({
        uri: databaseUrl,
        connectTimeout: 10_000,
      });
      try {
        return await readSchemaState(connection);
      } finally {
        await connection.end().catch(() => {});
      }
    },
    target: async id => {
      // No company registry to read (or it cannot be reached): reported as "not in the backup list".
      try {
        targets ??= await backupTargets(env);
      } catch {
        return null;
      }
      return targets.find(t => t.kind === "company" && t.id === id) ?? null;
    },
    backup: backupTarget,
    log,
  };
}

/** How many companies are backed up at once before a schema change. */
export const PROTECT_AT_ONCE = 3;

/**
 * Run `work` over `items`, at most `limit` at a time. Every item is attempted; if any fail, the
 * first failure is thrown once all have settled, so nothing is left half-running behind an error.
 */
export async function inParallel<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<unknown>
): Promise<void> {
  let next = 0;
  const failures: unknown[] = [];
  const runner = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await work(item);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, runner)
  );
  if (failures.length) throw failures[0];
}
