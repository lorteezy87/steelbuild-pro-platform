import type { ImportReport } from "./importBackup";

/**
 * A timed restore drill for one company, safe on the live server.
 *
 * Restores the company's newest off-site backup into a new, separate company, suspends that copy at
 * once so nobody can work in it, checks it, and (unless asked to keep it) deletes it again. The live
 * company is never touched. The report measures the two numbers that matter:
 *
 *  - recovery point: how old the newest backup was when the drill started, i.e. how much work would
 *    have been lost had the company been lost at that moment;
 *  - recovery time: how long the restore and its checks took, start to finish.
 *
 * Both are compared with stated targets (docs/RESTORE_RUNBOOK.md). Anything short of a clean pass is
 * listed in `problems` and the command exits non-zero.
 */
export type DrillTargets = {
  /** Most minutes a restore of one company may take. */
  rtoMinutes: number;
  /** Most hours of work a company may lose. */
  rpoHours: number;
};

export const DEFAULT_TARGETS: DrillTargets = { rtoMinutes: 240, rpoHours: 26 };

export type DrillDeps = {
  /** Restore the source company's newest backup into a new company with this ID. */
  restore: (copyId: string) => Promise<ImportReport>;
  suspend: (copyId: string) => Promise<void>;
  /** Rows in the copy that point at a row that does not exist. */
  orphanRows: (copyId: string) => Promise<number>;
  /** Permanently remove the (suspended) copy. */
  remove: (copyId: string) => Promise<{ deleted: boolean; blockers: string[] }>;
  /** True when this server keeps files in object storage, so a restore must put them there. */
  expectBucket: boolean;
  now?: () => number;
  log?: (line: string) => void;
};

export type DrillReport = {
  source: string;
  copy: string;
  startedAt: string;
  backupCreatedAt: string | null;
  recoveryPoint: { hoursOld: number | null; targetHours: number; met: boolean };
  recoveryTime: { minutes: number; targetMinutes: number; met: boolean };
  phases: {
    restoreSeconds: number;
    checksSeconds: number;
    cleanupSeconds: number;
  };
  restored: {
    tables: number;
    rows: number;
    files: number;
    bytes: number;
    filesIn: "disk" | "bucket";
  } | null;
  orphanRows: number | null;
  kept: boolean;
  removed: boolean;
  problems: string[];
  passed: boolean;
};

/** A new ID for the drill copy: never an existing company, unique per minute. */
export function drillCopyId(company: string, at: Date): string {
  const stamp = at.toISOString().replace(/\D/g, "").slice(0, 12);
  const base = company.slice(0, 40 - "-drill-".length - stamp.length);
  return `${base.replace(/-+$/, "")}-drill-${stamp}`;
}

export async function runRestoreDrill(
  company: string,
  options: { keep?: boolean; targets?: Partial<DrillTargets> },
  deps: DrillDeps
): Promise<DrillReport> {
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? (() => undefined);
  const targets = { ...DEFAULT_TARGETS, ...options.targets };
  const started = now();
  const copy = drillCopyId(company, new Date(started));
  const problems: string[] = [];
  const seconds = (from: number) => Math.round((now() - from) / 1000);

  let restored: ImportReport | null = null;
  let restoreSeconds = 0;
  let checksSeconds = 0;
  let cleanupSeconds = 0;
  let orphanRows: number | null = null;
  let removed = false;
  // A restore that fails part-way removes its own half-made copy (importBackup), so only a finished
  // one needs cleaning up here.
  let created = false;

  log(`Restoring the newest backup of ${company} into ${copy}...`);
  const restoreStart = now();
  try {
    restored = await deps.restore(copy);
    created = true;
  } catch (error) {
    problems.push(
      `Restore failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  restoreSeconds = seconds(restoreStart);

  if (restored) {
    const checksStart = now();
    // Nobody works in a drill copy: suspended before anything else is looked at. The restore registers
    // it active, so a failed suspend is retried once and then reported first: the copy may be live.
    let suspended = false;
    for (let attempt = 0; attempt < 2 && !suspended; attempt++) {
      try {
        await deps.suspend(copy);
        suspended = true;
      } catch (error) {
        if (attempt === 1)
          problems.push(
            `URGENT: the drill copy ${copy} could not be suspended (${error instanceof Error ? error.message : String(error)}) and may be open to the company's people. Run now: node dist/control.js suspend ${copy}`
          );
      }
    }
    log(
      `Restored ${restored.tables} tables, ${restored.rows} rows (counts match the backup), ${restored.files.copied} files.`
    );
    if (restored.files.skipped.length)
      problems.push(
        `${restored.files.skipped.length} file(s) in the backup were not restored: ${restored.files.skipped.slice(0, 5).join(", ")}`
      );
    if (deps.expectBucket && restored.filesIn !== "bucket")
      problems.push(
        "Files were restored to the server's disk, not object storage: a restart or redeploy would lose them."
      );
    try {
      orphanRows = await deps.orphanRows(copy);
      if (orphanRows > 0)
        problems.push(
          `${orphanRows} row(s) in the restored copy point at rows that do not exist.`
        );
    } catch (error) {
      problems.push(
        `Orphan check failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    checksSeconds = seconds(checksStart);
  }

  // The clock stops when the copy is restored and checked: cleanup is not part of a real recovery.
  const minutes = Math.round(((now() - started) / 60_000) * 10) / 10;

  if (created && !options.keep) {
    const cleanupStart = now();
    try {
      const result = await deps.remove(copy);
      removed = result.deleted;
      if (!removed)
        problems.push(
          `The drill copy ${copy} was not removed: ${result.blockers.join("; ") || "unknown reason"}. It is suspended; remove it with delete-company.`
        );
    } catch (error) {
      problems.push(
        `Removing the drill copy failed: ${error instanceof Error ? error.message : String(error)}. It is suspended; remove it with delete-company.`
      );
    }
    cleanupSeconds = seconds(cleanupStart);
  }

  const backupCreatedAt = restored?.backupCreatedAt ?? null;
  const hoursOld =
    backupCreatedAt === null
      ? null
      : Math.round(((started - Date.parse(backupCreatedAt)) / 3_600_000) * 10) /
        10;
  const rpoMet = hoursOld !== null && hoursOld <= targets.rpoHours;
  const rtoMet = !!restored && minutes <= targets.rtoMinutes;
  if (hoursOld !== null && !rpoMet)
    problems.push(
      `The newest backup was ${hoursOld} hours old; the target is ${targets.rpoHours}. Check the backup schedule and /api/ready.`
    );
  if (restored && !rtoMet)
    problems.push(
      `The restore took ${minutes} minutes; the target is ${targets.rtoMinutes}.`
    );

  return {
    source: company,
    copy,
    startedAt: new Date(started).toISOString(),
    backupCreatedAt,
    recoveryPoint: { hoursOld, targetHours: targets.rpoHours, met: rpoMet },
    recoveryTime: { minutes, targetMinutes: targets.rtoMinutes, met: rtoMet },
    phases: { restoreSeconds, checksSeconds, cleanupSeconds },
    restored: restored
      ? {
          tables: restored.tables,
          rows: restored.rows,
          files: restored.files.copied,
          bytes: restored.files.bytes,
          filesIn: restored.filesIn,
        }
      : null,
    orphanRows,
    kept: !!options.keep && created,
    removed,
    problems,
    passed: problems.length === 0,
  };
}
