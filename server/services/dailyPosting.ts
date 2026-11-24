import { and, asc, eq, inArray } from "drizzle-orm";
import {
  dailyReports,
  dailyReportPostings,
  settings,
  tasks,
} from "../../drizzle/schema";
import type { Db } from "../db";
import { bad } from "../routers/_util";

export type ReportTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type ReportAction =
  | "save"
  | "submit"
  | "approve"
  | "reject"
  | "reopen"
  | "remove";
export function assertReportTransition(status: string, action: ReportAction) {
  const allowed: Record<ReportAction, string[]> = {
    save: ["draft", "rejected"],
    submit: ["draft", "rejected"],
    approve: ["submitted"],
    reject: ["submitted"],
    reopen: ["approved"],
    remove: ["draft", "rejected"],
  };
  if (!allowed[action].includes(status))
    bad(`Cannot ${action} a ${status} report`);
}

/** All report writers must acquire this lock before reading mutable state/children. */
export async function lockReport(tx: ReportTx, id: number, projectId: number) {
  const [report] = await tx
    .select()
    .from(dailyReports)
    .where(eq(dailyReports.id, id))
    .for("update");
  if (!report) bad("Daily report not found");
  if (report.projectId !== projectId) bad("Report belongs to another job");
  return report;
}

/** Called under the report lock. A request key is scoped to one report and action. */
export async function postingReplay(
  tx: ReportTx,
  reportId: number,
  action: "approve" | "reopen",
  requestId?: string
) {
  if (!requestId) return false;
  const [previous] = await tx
    .select()
    .from(dailyReportPostings)
    .where(
      and(
        eq(dailyReportPostings.reportId, reportId),
        eq(dailyReportPostings.requestId, requestId)
      )
    );
  if (previous && previous.action !== action)
    bad("Request ID was already used for another action");
  return !!previous;
}

/** Share-lock the settings row for this transaction; prevents concurrent lock-date edits. */
export async function reportTimeLock(tx: ReportTx): Promise<string | null> {
  const [row] = await tx
    .select()
    .from(settings)
    .where(eq(settings.key, "org"))
    .for("share");
  return (
    (row?.value as { timeLockedThrough?: string | null } | null)
      ?.timeLockedThrough || null
  );
}

/** Parent task locks are held by the caller. Hierarchy writers take the same lock. */
export async function assertProgressLeaves(tx: ReportTx, ids: number[]) {
  if (!ids.length) return;
  const children = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(inArray(tasks.parentId, [...new Set(ids)]))
    .orderBy(asc(tasks.id))
    .for("update");
  if (children.length)
    bad(
      "Production must reference a leaf task or sequence; move or remove summary progress first"
    );
}

export async function lockSavedReportTasks(
  tx: ReportTx,
  projectId: number,
  crewTasks: (number | null | undefined)[],
  progressTasks: number[]
) {
  const ids = [
    ...new Set(
      [...crewTasks, ...progressTasks].filter((id): id is number => id != null)
    ),
  ];
  if (!ids.length) return;
  const rows = await tx
    .select({ id: tasks.id, projectId: tasks.projectId })
    .from(tasks)
    .where(inArray(tasks.id, ids))
    .orderBy(asc(tasks.id))
    .for("update");
  if (rows.length !== ids.length || rows.some(t => t.projectId !== projectId))
    bad(
      "A report task is missing or belongs to another job; refresh the task selection"
    );
  await assertProgressLeaves(tx, progressTasks);
}
