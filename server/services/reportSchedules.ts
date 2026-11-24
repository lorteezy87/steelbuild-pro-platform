import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import {
  reportSchedules,
  reportSnapshots,
  reports,
  users,
  reportScheduleRuns,
  reportScheduleReceipts,
  notifications,
  settings,
} from "../../drizzle/schema";
import { db, type Db } from "../db";
import { getSetting } from "../bootstrap";
import { loadSecurity, invalidateRoleCache } from "../security/guard";
import { wantsNotification } from "../../shared/prefs";
import { loadPrefsFor } from "./prefs";
import { assertReportSourceAccess, runReport } from "./reports";
import type { SourceKey } from "../../shared/reports";
import { nextRun } from "./reports/nextRun";
import { capSnapshot } from "./reports/snapshot";
export { nextRun } from "./reports/nextRun";
export {
  capSnapshot,
  SNAPSHOT_ROW_CAP,
  SNAPSHOT_BYTE_CAP,
} from "./reports/snapshot";
export function canReceiveReport(
  user:
    | { id: number; isActive: boolean; accessType: string; role: string }
    | undefined,
  report: { ownerId: number; isShared: boolean }
): boolean {
  return (
    !!user?.isActive &&
    user.accessType !== "passive" &&
    (report.isShared || report.ownerId === user.id || user.role === "admin")
  );
}
type Schedule = typeof reportSchedules.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Includes monotonic edit timestamp (see scheduleEditRevision), excludes worker bookkeeping.
export function reportScheduleRevision(s: Schedule) {
  const { lastRunAt, lastError, ...editable } = s;
  return createHash("sha256").update(JSON.stringify(editable)).digest("hex");
}
async function databaseNow(tx: Tx) {
  const [rows] = await tx.execute(sql`select unix_timestamp() as seconds`);
  const row = (rows as unknown as { seconds: number }[])[0];
  return new Date(Number(row.seconds) * 1000);
}
export async function claimReportOccurrence(d: Db, schedule: Schedule) {
  return d.transaction(async tx => {
    const [current] = await tx
      .select()
      .from(reportSchedules)
      .where(eq(reportSchedules.id, schedule.id))
      .for("update");
    const revision = reportScheduleRevision(schedule);
    if (
      !current?.isActive ||
      !current.nextRunAt ||
      reportScheduleRevision(current) !== revision
    )
      return null;
    const now = await databaseNow(tx);
    if (current.nextRunAt > now) return null;
    const [run] = await tx
      .select()
      .from(reportScheduleRuns)
      .where(
        and(
          eq(reportScheduleRuns.scheduleId, schedule.id),
          eq(reportScheduleRuns.dueAt, current.nextRunAt),
          eq(reportScheduleRuns.revision, revision)
        )
      )
      .for("update");
    if (run && (run.status !== "pending" || run.leaseUntil > now)) return null;
    const receipts = run
      ? await tx
          .select()
          .from(reportScheduleReceipts)
          .where(eq(reportScheduleReceipts.runId, run.id))
      : [];
    const completionOnly =
      !!run &&
      [...new Set(current.recipientIds)].every(id =>
        receipts.some(r => r.userId === id)
      );
    if (run && run.attempts >= 5 && !completionOnly) {
      await tx
        .update(reportScheduleRuns)
        .set({ status: "failed", leaseUntil: now })
        .where(eq(reportScheduleRuns.id, run.id));
      await tx
        .update(reportSchedules)
        .set({
          isActive: false,
          lastError: (
            "Run failed after 5 attempts; schedule paused. Re-enable to retry. " +
            (current.lastError ?? "Worker lease expired before completion.")
          ).slice(0, 500),
          updatedAt: schedule.updatedAt,
        })
        .where(eq(reportSchedules.id, schedule.id));
      return null;
    }
    const token = randomUUID(),
      leaseUntil = new Date(now.getTime() + 5 * 60_000);
    if (run) {
      await tx
        .update(reportScheduleRuns)
        .set({
          token,
          leaseUntil,
          attempts: run.attempts + (completionOnly ? 0 : 1),
        })
        .where(eq(reportScheduleRuns.id, run.id));
      return {
        ...run,
        token,
        leaseUntil,
        completionOnly,
        attempts: run.attempts + (completionOnly ? 0 : 1),
      };
    }
    const [{ id }] = await tx
      .insert(reportScheduleRuns)
      .values({
        scheduleId: schedule.id,
        dueAt: current.nextRunAt,
        revision,
        token,
        leaseUntil,
        attempts: 1,
      })
      .$returningId();
    return {
      id,
      scheduleId: schedule.id,
      dueAt: current.nextRunAt,
      revision,
      token,
      leaseUntil,
      attempts: 1,
      completionOnly: false,
    };
  });
}
type Claim = NonNullable<Awaited<ReturnType<typeof claimReportOccurrence>>>;
async function fence(tx: Tx, schedule: Schedule, claim: Claim) {
  const [current] = await tx
    .select()
    .from(reportSchedules)
    .where(eq(reportSchedules.id, schedule.id))
    .for("update");
  if (!current?.isActive || reportScheduleRevision(current) !== claim.revision)
    return false;
  const [run] = await tx
    .select()
    .from(reportScheduleRuns)
    .where(eq(reportScheduleRuns.id, claim.id))
    .for("update");
  return (
    !!run &&
    run.status === "pending" &&
    run.token === claim.token &&
    run.leaseUntil > (await databaseNow(tx))
  );
}
/** Atomic publication boundary. Exposed for real-DB failure-injection verification. */
export async function commitReportRecipient(
  d: Db,
  schedule: Schedule,
  claim: Claim,
  userId: number,
  publish: (
    tx: Tx
  ) => Promise<{ snapshotId: number; notificationId: number | null } | null>
) {
  return d.transaction(async tx => {
    if (!(await fence(tx, schedule, claim))) return false;
    const [receipt] = await tx
      .select()
      .from(reportScheduleReceipts)
      .where(
        and(
          eq(reportScheduleReceipts.runId, claim.id),
          eq(reportScheduleReceipts.userId, userId)
        )
      );
    if (receipt) return true;
    const published = await publish(tx);
    if (!(await fence(tx, schedule, claim)))
      throw new Error("Report lease expired during publication");
    await tx
      .insert(reportScheduleReceipts)
      .values({
        runId: claim.id,
        userId,
        snapshotId: published?.snapshotId ?? null,
        notificationId: published?.notificationId ?? null,
        status: published ? "delivered" : "skipped",
      });
    return true;
  });
}
export async function finishReportOccurrence(
  d: Db,
  schedule: Schedule,
  claim: Claim,
  timezone: string,
  errors: string[] = []
) {
  return d.transaction(async tx => {
    if (!(await fence(tx, schedule, claim))) return false;
    const receipts = await tx
      .select()
      .from(reportScheduleReceipts)
      .where(eq(reportScheduleReceipts.runId, claim.id));
    const complete = [...new Set(schedule.recipientIds)].every(id =>
      receipts.some(r => r.userId === id)
    );
    const now = await databaseNow(tx);
    await tx
      .update(reportSchedules)
      .set({
        ...(complete
          ? { nextRunAt: nextRun(schedule, now, timezone), lastRunAt: now }
          : {}),
        lastError: errors.length ? errors.join("; ").slice(0, 500) : null,
        updatedAt: schedule.updatedAt,
      })
      .where(eq(reportSchedules.id, schedule.id));
    await tx
      .update(reportScheduleRuns)
      .set({ status: complete ? "complete" : "pending", leaseUntil: now })
      .where(eq(reportScheduleRuns.id, claim.id));
    return complete;
  });
}
/** Durable occurrence and recipient receipts are the correctness boundary, not the outer job lock. */
export async function runReportSchedules(): Promise<void> {
  const d = await db();
  const org = await getSetting<{ timezone?: string }>("org", {});
  const due = await d
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.isActive, true),
        lte(reportSchedules.nextRunAt, sql`current_timestamp()`)
      )
    )
    .limit(200);
  for (const schedule of due) {
    const claim = await claimReportOccurrence(d, schedule);
    if (!claim) continue;
    if (claim.completionOnly) {
      await finishReportOccurrence(
        d,
        schedule,
        claim,
        org.timezone || "America/Phoenix"
      );
      continue;
    }
    const errors: string[] = [];
    try {
      const [report] = await d
        .select()
        .from(reports)
        .where(eq(reports.id, schedule.reportId));
      if (!report) throw new Error("Report no longer exists");
      const [owner] = await d
        .select()
        .from(users)
        .where(eq(users.id, schedule.ownerId));
      if (!canReceiveReport(owner, report))
        throw new Error("Schedule owner can no longer open this report");
      assertReportSourceAccess(
        await loadSecurity(owner),
        report.config.source as SourceKey
      );
      for (const userId of [...new Set(schedule.recipientIds)]) {
        try {
          const [receipt] = await d
            .select()
            .from(reportScheduleReceipts)
            .where(
              and(
                eq(reportScheduleReceipts.runId, claim.id),
                eq(reportScheduleReceipts.userId, userId)
              )
            );
          if (receipt) continue;
          const [recipient] = await d
            .select()
            .from(users)
            .where(eq(users.id, userId));
          if (!canReceiveReport(recipient, report)) {
            if (
              !(await commitReportRecipient(
                d,
                schedule,
                claim,
                userId,
                async () => null
              ))
            )
              break;
            continue;
          }
          invalidateRoleCache();
          const recipientSecurity = await loadSecurity(recipient);
          const securityRevision = (
            security: Awaited<ReturnType<typeof loadSecurity>>
          ) =>
            JSON.stringify(security, (_key, value) =>
              value instanceof Map
                ? [...value]
                : value instanceof Set
                  ? [...value]
                  : value
            );
          const result = capSnapshot(
            await runReport(
              recipientSecurity,
              report.config,
              schedule.params ?? undefined
            )
          );
          const prefs = (await loadPrefsFor([userId])).get(userId);
          const committed = await commitReportRecipient(
            d,
            schedule,
            claim,
            userId,
            async tx => {
              const [latestReport] = await tx
                .select()
                .from(reports)
                .where(eq(reports.id, report.id))
                .for("update");
              const members = await tx
                .select()
                .from(users)
                .where(
                  inArray(users.id, [...new Set([userId, schedule.ownerId])])
                )
                .orderBy(users.id)
                .for("update");
              const latestRecipient = members.find(u => u.id === userId),
                latestOwner = members.find(u => u.id === schedule.ownerId);
              if (
                !latestReport ||
                !canReceiveReport(latestOwner, latestReport) ||
                !canReceiveReport(latestRecipient, latestReport)
              )
                throw new Error("Report access revoked while generating");
              if (
                JSON.stringify(latestReport.config) !==
                JSON.stringify(report.config)
              )
                throw new Error("Report changed while generating");
              assertReportSourceAccess(
                await loadSecurity(latestOwner!),
                latestReport.config.source as SourceKey
              );
              invalidateRoleCache();
              const currentSecurity = await loadSecurity(latestRecipient!);
              assertReportSourceAccess(
                currentSecurity,
                latestReport.config.source as SourceKey
              );
              if (
                securityRevision(currentSecurity) !==
                securityRevision(recipientSecurity)
              )
                throw new Error(
                  "Recipient permissions changed while generating"
                );
              const [{ id: snapshotId }] = await tx
                .insert(reportSnapshots)
                .values({
                  reportId: report.id,
                  scheduleId: schedule.id,
                  userId,
                  reportName: report.name,
                  config: report.config,
                  params: schedule.params,
                  result,
                  rowCount: result.totalRows,
                })
                .$returningId();
              let notificationId: number | null = null;
              if (!prefs || wantsNotification(prefs, "report")) {
                const [{ id }] = await tx
                  .insert(notifications)
                  .values({
                    userId,
                    title:
                      `${report.name} — ${schedule.frequency} snapshot`.slice(
                        0,
                        255
                      ),
                    link: `/reports/snapshots/${snapshotId}`,
                  })
                  .$returningId();
                notificationId = id;
                await tx
                  .insert(settings)
                  .values({
                    key: `notification-kind:${id}`,
                    value: { kind: "report", at: new Date().toISOString() },
                  });
              }
              return { snapshotId, notificationId };
            }
          );
          if (!committed) break;
        } catch (error) {
          errors.push(
            `Recipient ${userId}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
    await finishReportOccurrence(
      d,
      schedule,
      claim,
      org.timezone || "America/Phoenix",
      errors
    );
  }
  // Receipt identities are retained even after snapshot retention removes the corresponding payload.
  await d
    .delete(reportSnapshots)
    .where(
      lt(reportSnapshots.createdAt, new Date(Date.now() - 400 * 86400000))
    );
  for (const schedule of due)
    for (const userId of [...new Set(schedule.recipientIds)]) {
      const history = await d
        .select({ id: reportSnapshots.id })
        .from(reportSnapshots)
        .where(
          and(
            eq(reportSnapshots.scheduleId, schedule.id),
            eq(reportSnapshots.userId, userId)
          )
        )
        .orderBy(desc(reportSnapshots.createdAt), desc(reportSnapshots.id));
      const oldIds = history.slice(26).map(r => r.id);
      if (oldIds.length)
        await d
          .delete(reportSnapshots)
          .where(inArray(reportSnapshots.id, oldIds));
    }
}
