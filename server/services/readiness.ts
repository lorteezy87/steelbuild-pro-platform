import { eq, inArray } from "drizzle-orm";
import {
  deliveries,
  drawingSheets,
  readinessRecords,
  taskGates,
  wfApps,
  wfItems,
} from "../../drizzle/schema";
import {
  deliveryState,
  logState,
  resolveRecord,
  sheetState,
  type LinkedState,
  type ReadinessRecord,
  type ResolvedRecord,
} from "@shared/readiness";
import type { Db } from "../db";

/**
 * A job's readiness records with their current status (linked records follow the delivery, log item or drawing sheet
 * they point at), and which tasks each one gates. Used by the scheduler, the task list and the readiness screen.
 */
export type ProjectReadiness = {
  records: ResolvedRecord[];
  byTask: Map<number, ResolvedRecord[]>;
  taskIdsByRecord: Map<number, number[]>;
};

export async function loadReadiness(
  d: Pick<Db, "select">,
  projectId: number
): Promise<ProjectReadiness> {
  const rows = await d
    .select()
    .from(readinessRecords)
    .where(eq(readinessRecords.projectId, projectId));
  const gates = await d
    .select()
    .from(taskGates)
    .where(eq(taskGates.projectId, projectId));
  const ids = (type: string) =>
    Array.from(
      new Set(
        rows
          .filter(r => r.linkType === type && r.linkId != null)
          .map(r => r.linkId!)
      )
    );
  const linked = new Map<string, LinkedState>();
  // A link only counts when it points inside the same job: a record can never surface another job's data.
  const loadIds = ids("delivery"),
    logIds = ids("log"),
    sheetIds = ids("sheet");
  if (loadIds.length)
    for (const x of await d
      .select()
      .from(deliveries)
      .where(inArray(deliveries.id, loadIds)))
      if (x.projectId === projectId)
        linked.set(`delivery:${x.id}`, deliveryState(x));
  if (logIds.length) {
    const items = await d
      .select({
        id: wfItems.id,
        projectId: wfItems.projectId,
        number: wfItems.number,
        title: wfItems.title,
        dueDate: wfItems.dueDate,
        closedAt: wfItems.closedAt,
        appName: wfApps.name,
      })
      .from(wfItems)
      .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
      .where(inArray(wfItems.id, logIds));
    for (const x of items)
      if (x.projectId === projectId) linked.set(`log:${x.id}`, logState(x));
  }
  if (sheetIds.length)
    for (const x of await d
      .select()
      .from(drawingSheets)
      .where(inArray(drawingSheets.id, sheetIds)))
      if (x.projectId === projectId) linked.set(`sheet:${x.id}`, sheetState(x));

  const records = rows
    .map(r => {
      const rec = r as unknown as ReadinessRecord;
      return resolveRecord(
        rec,
        rec.linkType !== "none" && rec.linkId != null
          ? (linked.get(`${rec.linkType}:${rec.linkId}`) ?? { missing: true })
          : null
      );
    })
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) ||
        a.ref.localeCompare(b.ref, undefined, { numeric: true })
    );
  const byId = new Map(records.map(r => [r.id, r]));
  const byTask = new Map<number, ResolvedRecord[]>();
  const taskIdsByRecord = new Map<number, number[]>();
  for (const g of gates) {
    const rec = byId.get(g.recordId);
    if (!rec) continue;
    if (!byTask.has(g.taskId)) byTask.set(g.taskId, []);
    byTask.get(g.taskId)!.push(rec);
    if (!taskIdsByRecord.has(g.recordId)) taskIdsByRecord.set(g.recordId, []);
    taskIdsByRecord.get(g.recordId)!.push(g.taskId);
  }
  return { records, byTask, taskIdsByRecord };
}
