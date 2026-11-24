import { tenantStateKey } from "../tenantState";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { activities, dailyReportPostings } from "../../drizzle/schema";
import { db } from "../db";
import { recomputeProject } from "./recompute";
import { withDatabaseTransaction } from "../transactionContext";

/** Durable, at-least-once projection recovery. Rows remain pending on any failure.
 * Multiple server workers claim different rows with SKIP LOCKED. Recompute is
 * derived from live ledgers and can safely repeat after crash-before-ack.
 */
const workers = new Map<string, Promise<void>>();
export function drainDailyPostingRecomputes(limit = 20): Promise<void> {
  // One worker per process; other instances use SKIP LOCKED. All projection
  // writes and acknowledgement share the same transaction/connection.
  const key = tenantStateKey();
  let running = workers.get(key);
  if (!running) {
    running = drain(limit).finally(() => {
      workers.delete(key);
    });
    workers.set(key, running);
  }
  return running;
}
async function drain(limit: number) {
  const d = await db();
  for (let i = 0; i < limit; i++) {
    let selected: number | undefined;
    try {
      const found = await withDatabaseTransaction(async () => {
        const tx = await db();
        const [pending] = await tx
          .select()
          .from(dailyReportPostings)
          .where(
            and(
              isNull(dailyReportPostings.recomputedAt),
              isNull(dailyReportPostings.recomputeFailedAt),
              sql`(${dailyReportPostings.recomputeNextAttemptAt} IS NULL OR ${dailyReportPostings.recomputeNextAttemptAt} <= CURRENT_TIMESTAMP)`
            )
          )
          .orderBy(asc(dailyReportPostings.id))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!pending) return false;
        selected = pending.id;
        const snapshot = pending.snapshot as { report: { projectId: number } };
        if (!(await recomputeProject(snapshot.report.projectId)))
          throw new Error("Projection project is missing");
        await tx
          .update(dailyReportPostings)
          .set({
            recomputedAt: new Date(),
            recomputeError: null,
            recomputeNextAttemptAt: null,
          })
          .where(eq(dailyReportPostings.id, pending.id));
        return true;
      });
      if (!found) break;
    } catch (error) {
      if (selected === undefined) throw error;
      // Failed work rolled back first. Persist retry state separately without
      // overwriting a concurrent worker's successful acknowledgement.
      await d.execute(sql`UPDATE ${dailyReportPostings}
        SET recomputeFailedAt=CASE WHEN recomputeAttempts+1 >= 5 THEN CURRENT_TIMESTAMP ELSE NULL END,
            recomputeNextAttemptAt=DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 60 SECOND),
            recomputeError='Projection failed; inspect source data before retrying',
            recomputeAttempts=recomputeAttempts+1
        WHERE id=${selected} AND recomputedAt IS NULL AND recomputeFailedAt IS NULL`);
      console.warn(
        JSON.stringify({
          event: "projection_recovery_failed",
          postingId: selected,
          tenant: tenantStateKey(),
        })
      );
      // Continue other due receipts: a poison row must not starve the queue.
    }
  }
}

/** Offline operator repair only. No customer HTTP route or automatic failed-job reset. */
export async function retryFailedProjection(
  id: number,
  operator: string,
  reason: string
) {
  if (!Number.isSafeInteger(id) || id < 1 || !operator.trim() || !reason.trim())
    throw new Error("Posting, operator and reason required");
  return withDatabaseTransaction(async () => {
    const d = await db();
    const [row] = await d
      .select()
      .from(dailyReportPostings)
      .where(eq(dailyReportPostings.id, id))
      .for("update");
    if (!row?.recomputeFailedAt || row.recomputedAt)
      throw new Error("Posting is not a failed projection");
    await d
      .update(dailyReportPostings)
      .set({
        recomputeAttempts: 0,
        recomputeError: null,
        recomputeNextAttemptAt: null,
        recomputeFailedAt: null,
      })
      .where(eq(dailyReportPostings.id, id));
    const projectId = (row.snapshot as { report: { projectId: number } }).report
      .projectId;
    await d
      .insert(activities)
      .values({
        projectId,
        entityType: "dailyPosting",
        entityId: id,
        action: "retry_projection",
        summary: `Operator ${operator}: ${reason}`.slice(0, 500),
      });
    return { postingId: id, queued: true };
  });
}
