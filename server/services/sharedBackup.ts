import { copyStoreToDisk, fileStore } from "../fileStore";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withControlLock } from "../control/lock";
import { controlEnabled, listServedCompanies } from "../control/store";
import { diskless } from "../diskless";
import { reportError } from "../_core/monitoring";
import {
  backupConfig,
  listBackups,
  runOffsiteBackup,
  s3Client,
  type BackupConfig,
  type BackupHealth,
} from "./offsiteBackup";

/**
 * Off-site backup for shared hosting.
 *
 * Every company gets its own archive (its database and its private files) under its own folder in
 * the bucket, so one company can be restored, or handed its data, without touching another. The
 * company registry is backed up separately together with the key that opens it; without both, the
 * company archives could be restored but nobody could be routed to them.
 *
 * Archives use the same encrypted format as a self-hosted site, and `import-backup` restores them.
 * Each folder is pruned on its own, so a busy company never pushes out another company's history,
 * and a self-hosted site sharing the bucket (under `steelbuild/`) is never listed or pruned here.
 */

const DAY = 86_400_000;
export const companyPrefix = (id: string) => `shared/companies/${id}/`;
export const CONTROL_PREFIX = "shared/control/";

/** Shared hosting backs up daily and keeps two weeks unless told otherwise. */
export function sharedBackupConfig(
  env: NodeJS.ProcessEnv = process.env
): BackupConfig | null {
  const config = backupConfig(env);
  if (!config) return null;
  return {
    ...config,
    intervalDays: env.BACKUP_INTERVAL_DAYS ? config.intervalDays : 1,
    keep: env.BACKUP_KEEP ? config.keep : 14,
  };
}

export type BackupTarget = {
  id: string;
  prefix: string;
  databaseUrl: string;
  dataDir: string;
  kind: "company" | "control";
};

/** Everything that must be backed up right now: each served company, then the registry. */
export async function backupTargets(
  env: NodeJS.ProcessEnv = process.env
): Promise<BackupTarget[]> {
  const targets: BackupTarget[] = (await listServedCompanies()).map(c => ({
    id: c.id,
    prefix: companyPrefix(c.id),
    databaseUrl: c.config.databaseUrl,
    dataDir: c.storageRoot,
    kind: "company",
  }));
  if (env.CONTROL_DATABASE_URL)
    targets.push({
      id: "control",
      prefix: CONTROL_PREFIX,
      databaseUrl: env.CONTROL_DATABASE_URL,
      // Holds control.key when the key is kept on disk rather than in a setting.
      dataDir: path.join(env.LOCAL_DATA_DIR || "/data", "private"),
      kind: "control",
    });
  return targets;
}

export type TargetResult = {
  id: string;
  /** Upload time of the newest archive after this pass, or null when there is none. */
  newestAt: number | null;
  uploaded: string | null;
  error: string | null;
};

/**
 * Backs up one target when its newest archive is older than the interval (or always, with `force`).
 * A target with no data folder yet gets an empty one, so a brand-new company is still covered.
 */
export async function backupTarget(
  config: BackupConfig,
  target: BackupTarget,
  options: {
    force?: boolean;
    appVersion?: string;
    /** Report the newest archive's age and upload nothing (another process is doing the uploading). */
    observe?: boolean;
    /** No disk that lasts: build the archive in a temporary folder and remove it. Defaults to DISKLESS. */
    diskless?: boolean;
  } = {}
): Promise<TargetResult> {
  try {
    const [newest] = await listBackups(
      s3Client(config),
      config.bucket,
      target.prefix
    );
    const newestAt = newest?.LastModified?.getTime() ?? null;
    if (
      !options.force &&
      newestAt !== null &&
      Date.now() - newestAt < config.intervalDays * DAY
    )
      return { id: target.id, newestAt, uploaded: null, error: null };
    if (options.observe)
      return { id: target.id, newestAt, uploaded: null, error: null };
    const noDisk = options.diskless ?? diskless();
    const store = target.kind === "company" ? fileStore() : null;
    if (noDisk && target.kind === "company" && !store)
      throw new Error(
        "DISKLESS is on but object storage is not configured, so there are no files to archive"
      );
    let dataDir = target.dataDir;
    let scratch: string | null = null;
    if (noDisk) {
      // Nothing on this server's disk is the record: the files come from the bucket, the key from a
      // setting. The archive is built in a temporary folder that is removed below.
      scratch = await mkdtemp(path.join(tmpdir(), "sbbk-"));
      dataDir = scratch;
    } else
      try {
        await mkdir(dataDir, { recursive: true, mode: 0o700 });
      } catch {
        // The registry's folder may not be creatable when its key comes from a setting.
        scratch = await mkdtemp(path.join(tmpdir(), "sbbk-empty-"));
        dataDir = scratch;
      }
    try {
      // With object storage on, the bucket holds the files uploaded since the switch. Bring them
      // down next to the ones already on disk so the archive is complete either way. On a disk that
      // lasts, only files the folder does not have yet are fetched, so after the first pass this is
      // each day's new ones; without one, every file is fetched each time.
      if (store && (noDisk || !scratch))
        await copyStoreToDisk(store, target.id, dataDir);
      const result = await runOffsiteBackup(config, {
        databaseUrl: target.databaseUrl,
        dataDir,
        appVersion: options.appVersion,
        prefix: target.prefix,
        kind: target.kind,
      });
      return {
        id: target.id,
        newestAt: Date.now(),
        uploaded: `${result.objectKey} (${(result.bytes / 1_048_576).toFixed(1)} MB, ${Object.keys(result.manifest.database.rowCounts).length} tables, ${result.manifest.data.files} files; pruned ${result.pruned})`,
        error: null,
      };
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  } catch (error) {
    // Messages here come from this codebase, the database driver or the storage client; none carry a credential.
    return {
      id: target.id,
      newestAt: null,
      uploaded: null,
      error: (error instanceof Error ? error.message : String(error)).slice(
        0,
        300
      ),
    };
  }
}

type State = {
  configured: boolean;
  intervalDays: number;
  checkedAt: number | null;
  results: TargetResult[];
};
const state: State = {
  configured: false,
  intervalDays: 1,
  checkedAt: null,
  results: [],
};

/** Worst case across every company and the registry; one word, safe for a public health check. */
export function sharedBackupHealth(s: State, now = Date.now()): BackupHealth {
  if (!s.configured) return "off";
  if (s.checkedAt === null) return "pending";
  if (s.results.some(r => r.error)) return "failed";
  if (
    s.results.some(
      r => r.newestAt === null || now - r.newestAt > (s.intervalDays + 1) * DAY
    )
  )
    return "stale";
  return "ok";
}
export const sharedBackupStatus = (now = Date.now()) => ({
  health: sharedBackupHealth(state, now),
  failing: state.results.filter(r => r.error).map(r => r.id),
});

let timer: NodeJS.Timeout | null = null;
let inFlight = false;

/** One pass over every target, one at a time so a large company does not starve the server. */
export async function runSharedBackups(
  config: BackupConfig,
  options: {
    force?: boolean;
    only?: string;
    appVersion?: string;
    observe?: boolean;
  } = {}
) {
  const results: TargetResult[] = [];
  for (const target of await backupTargets()) {
    if (options.only && target.id !== options.only) continue;
    results.push(await backupTarget(config, target, options));
  }
  return results;
}

/**
 * One scheduled check. With more than one app process, only the one holding the "backup" lock
 * uploads; the others look at how old each newest archive is, so every process can still answer
 * the health check truthfully.
 */
export async function checkOnce(
  config: BackupConfig,
  deps: {
    lock?: typeof withControlLock;
    run?: typeof runSharedBackups;
    locking?: boolean;
  } = {}
) {
  const run = deps.run ?? runSharedBackups;
  const appVersion = process.env.RAILWAY_DEPLOYMENT_ID;
  if (!(deps.locking ?? controlEnabled())) return run(config, { appVersion });
  const attempt = await (deps.lock ?? withControlLock)("backup", () =>
    run(config, { appVersion })
  );
  return attempt.held ? attempt.value : run(config, { observe: true });
}

/** Hourly check, first one two minutes after start. Does nothing unless the BACKUP_* settings are present. */
export function startSharedBackups() {
  if (timer) return;
  let config: BackupConfig | null;
  try {
    config = sharedBackupConfig();
  } catch (error) {
    console.warn(
      "[backup] disabled:",
      error instanceof Error ? error.message : error
    );
    return;
  }
  if (!config) {
    console.warn(
      "[backup] off-site backup not configured (BACKUP_S3_* / BACKUP_ENCRYPTION_KEY); company data is NOT being backed up"
    );
    return;
  }
  const active = config;
  state.configured = true;
  state.intervalDays = active.intervalDays;
  const check = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const results = await checkOnce(active);
      for (const r of results) {
        if (r.uploaded) console.log(`[backup] ${r.id}: uploaded ${r.uploaded}`);
        if (r.error) {
          console.warn(`[backup] ${r.id}: FAILED: ${r.error}`);
          reportError(new Error(`Backup failed for ${r.id}: ${r.error}`), {
            kind: "background",
            route: "backup.company",
            company: r.id,
          });
        }
      }
      state.results = results;
    } catch (error) {
      state.results = [
        {
          id: "all",
          newestAt: null,
          uploaded: null,
          error: (error instanceof Error ? error.message : String(error)).slice(
            0,
            300
          ),
        },
      ];
      console.warn(`[backup] FAILED: ${state.results[0].error}`);
      reportError(error, { kind: "background", route: "backup.all" });
    } finally {
      state.checkedAt = Date.now();
      inFlight = false;
    }
  };
  setTimeout(check, 120_000).unref();
  timer = setInterval(check, 3_600_000);
  timer.unref();
  console.log(
    `[backup] off-site backup enabled for every company: every ${active.intervalDays} day(s), keeping ${active.keep} each`
  );
}
