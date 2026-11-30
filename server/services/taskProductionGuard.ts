import { and, asc, inArray, ne } from "drizzle-orm";
import {
  dailyReportProgress,
  productionEvents,
  tasks,
} from "../../drizzle/schema";
import type { ReportTx } from "./dailyPosting";
import { bad } from "../routers/_util";
/** Caller holds the affected task locks. Current reads see capture/approval committed before the lock. */
/**
 * Voided production contributions are kept as a record and still name their task, so a task that has
 * any cannot be deleted. Checked after assertNoTaskProduction, which has already refused active ones.
 */
export async function assertNoTaskProductionHistory(
  tx: ReportTx,
  ids: number[]
) {
  if (!ids.length) return;
  const kept = await tx
    .select({ id: productionEvents.id })
    .from(productionEvents)
    .where(inArray(productionEvents.taskId, ids))
    .orderBy(asc(productionEvents.id))
    .for("update");
  if (kept.length)
    bad(
      "This task (or its subtasks) has voided production contributions, which are kept as a record. Keep the task and mark it complete or rename it instead of deleting it."
    );
}

export async function assertNoTaskProduction(
  tx: ReportTx,
  ids: number[],
  operation = "deleting it or making it a summary"
) {
  if (!ids.length) return;
  // Match void's event-before-progress order. Do not take a report lock while holding task locks.
  const active = await tx
    .select({ id: productionEvents.id })
    .from(productionEvents)
    .where(
      and(
        inArray(productionEvents.taskId, ids),
        ne(productionEvents.status, "void")
      )
    )
    .orderBy(asc(productionEvents.id))
    .for("update");
  if (active.length)
    bad(
      `This task (or its subtasks) has active production contributions. Reopen and void them before ${operation}.`
    );
  const progress = await tx
    .select({ id: dailyReportProgress.id })
    .from(dailyReportProgress)
    .where(inArray(dailyReportProgress.taskId, ids))
    .orderBy(asc(dailyReportProgress.id))
    .for("update");
  if (progress.length)
    bad(
      `This task (or its subtasks) has daily report progress. Reopen and remove those progress lines before ${operation}.`
    );
}
/** Lock source/destination together in task-ID order; hold until the hierarchy write commits. */
export async function lockProductionParent(
  tx: ReportTx,
  projectId: number,
  parentId: number | null,
  sourceIds: number[] = []
) {
  const ids = [
    ...new Set([...sourceIds, ...(parentId == null ? [] : [parentId])]),
  ];
  if (!ids.length) return;
  const rows = await tx
    .select({ id: tasks.id, projectId: tasks.projectId })
    .from(tasks)
    .where(inArray(tasks.id, ids))
    .orderBy(asc(tasks.id))
    .for("update");
  if (
    rows.length !== ids.length ||
    rows.some(row => row.projectId !== projectId)
  )
    bad("Task or parent is missing or belongs to another job");
  if (parentId != null) await assertNoTaskProduction(tx, [parentId]);
}
