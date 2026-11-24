import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  deliveries,
  drawingSheets,
  readinessRecords,
  taskGates,
  tasks,
  wfApps,
  wfItems,
} from "../../drizzle/schema";
import {
  deliveryState,
  logState,
  READINESS_KIND_KEYS,
  READINESS_LINK_KEYS,
  READINESS_STATUSES,
  sheetState,
  type ReadinessLink,
} from "@shared/readiness";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { orgToday } from "../services/calendars";
import { loadReadiness } from "../services/readiness";
import { recomputeWithDownstream } from "../services/recompute";
import { bad, notFound, zDayOpt, zId, zText } from "./_util";

/**
 * Schedule readiness: records (drawing approval, material, fabrication, site) and the tasks they gate.
 * Seeing them needs access to the job; changing them needs the right to edit its tasks. Every change reschedules the job.
 */
type Ctx = Parameters<typeof requireJobModule>[0];
const zKind = z.enum(READINESS_KIND_KEYS as [string, ...string[]]);
const zStatus = z.enum(READINESS_STATUSES);
const zLink = z.enum(READINESS_LINK_KEYS as [string, ...string[]]);
const fields = {
  kind: zKind,
  ref: zText(200).min(1, "Give it a short name, such as Stair 2 shop drawings"),
  status: zStatus,
  forecastDate: zDayOpt,
  actualDate: zDayOpt,
  linkType: zLink,
  linkId: zId.nullable().optional(),
  notes: zText(1000).nullable().optional(),
};

async function linkExists(projectId: number, type: ReadinessLink, id: number) {
  const d = await db();
  const table =
    type === "delivery" ? deliveries : type === "log" ? wfItems : drawingSheets;
  const [row] = await d
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, id), eq(table.projectId, projectId)))
    .limit(1);
  return !!row;
}
/** Normalise what is stored: a link needs its target in this job; a completed record has an actual date; an unlinked record has no link id. */
async function clean(
  projectId: number,
  input: {
    status: string;
    forecastDate?: string | null;
    actualDate?: string | null;
    linkType: string;
    linkId?: number | null;
  }
) {
  const linkType = input.linkType as ReadinessLink;
  if (linkType !== "none") {
    if (input.linkId == null)
      bad("Choose the record to link to, or set the link to Not linked.");
    if (!(await linkExists(projectId, linkType, input.linkId!)))
      bad("That record is not on this job.");
  }
  const complete = input.status === "complete";
  return {
    status: input.status,
    forecastDate: input.forecastDate ?? null,
    actualDate: complete ? (input.actualDate ?? (await orgToday())) : null,
    linkType,
    linkId: linkType === "none" ? null : input.linkId!,
  };
}
async function ownRecord(ctx: Ctx, id: number) {
  const d = await db();
  const [record] = await d
    .select()
    .from(readinessRecords)
    .where(eq(readinessRecords.id, id))
    .limit(1);
  if (!record) notFound("Readiness record");
  await requireJobModule(ctx, record.projectId, "task.edit");
  return { d, record };
}
async function leafTasks(projectId: number, taskIds: number[]) {
  if (!taskIds.length) return [];
  const d = await db();
  const rows = await d
    .select({ id: tasks.id, isSummary: tasks.isSummary })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), inArray(tasks.id, taskIds)));
  if (rows.length !== new Set(taskIds).size)
    bad("One of those tasks is not on this job.");
  if (rows.some(r => r.isSummary))
    bad(
      "A gate goes on a task, not on a summary row. Attach it to the tasks under it."
    );
  return rows.map(r => r.id);
}

export const readinessRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const { records, taskIdsByRecord } = await loadReadiness(
        await db(),
        input.projectId
      );
      return {
        records: records.map(r => ({
          ...r,
          taskIds: taskIdsByRecord.get(r.id) ?? [],
        })),
      };
    }),

  /** App records a readiness record can follow: open and recent items of the chosen type on this job. */
  linkOptions: protectedProcedure
    .input(
      z.object({ projectId: zId, type: z.enum(["log", "delivery", "sheet"]) })
    )
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      if (input.type === "delivery") {
        const rows = await d
          .select()
          .from(deliveries)
          .where(eq(deliveries.projectId, input.projectId))
          .orderBy(desc(deliveries.id))
          .limit(300);
        return rows.map(x => ({ id: x.id, ...deliveryState(x) }));
      }
      if (input.type === "sheet") {
        const rows = await d
          .select()
          .from(drawingSheets)
          .where(eq(drawingSheets.projectId, input.projectId))
          .orderBy(drawingSheets.sheetNumber)
          .limit(1000);
        return rows.map(x => ({ id: x.id, ...sheetState(x) }));
      }
      const rows = await d
        .select({
          id: wfItems.id,
          number: wfItems.number,
          title: wfItems.title,
          dueDate: wfItems.dueDate,
          closedAt: wfItems.closedAt,
          appName: wfApps.name,
        })
        .from(wfItems)
        .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
        .where(
          and(eq(wfItems.projectId, input.projectId), isNull(wfItems.closedAt))
        )
        .orderBy(desc(wfItems.id))
        .limit(300);
      return rows.map(x => ({ id: x.id, ...logState(x) }));
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        ...fields,
        taskIds: z.array(zId).max(200).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      const d = await db();
      const values = await clean(input.projectId, input);
      const taskIds = await leafTasks(input.projectId, input.taskIds ?? []);
      const [result] = await d
        .insert(readinessRecords)
        .values({
          projectId: input.projectId,
          kind: input.kind,
          ref: input.ref,
          notes: input.notes ?? null,
          createdBy: ctx.user.id,
          ...values,
        });
      const id = Number((result as { insertId: number }).insertId);
      if (taskIds.length)
        await d
          .insert(taskGates)
          .values(
            taskIds.map(taskId => ({
              projectId: input.projectId,
              taskId,
              recordId: id,
            }))
          );
      await recomputeWithDownstream(input.projectId);
      return { id };
    }),

  update: protectedProcedure
    .input(z.object({ id: zId, ...fields }))
    .mutation(async ({ ctx, input }) => {
      const { d, record } = await ownRecord(ctx, input.id);
      const values = await clean(record.projectId, input);
      await d
        .update(readinessRecords)
        .set({
          kind: input.kind,
          ref: input.ref,
          notes: input.notes ?? null,
          ...values,
        })
        .where(eq(readinessRecords.id, record.id));
      await recomputeWithDownstream(record.projectId);
      return { ok: true };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const { d, record } = await ownRecord(ctx, input.id);
      await d.delete(taskGates).where(eq(taskGates.recordId, record.id));
      await d
        .delete(readinessRecords)
        .where(eq(readinessRecords.id, record.id));
      await recomputeWithDownstream(record.projectId);
      return { ok: true };
    }),

  /** Replace the set of records gating one task. */
  setTaskGates: protectedProcedure
    .input(z.object({ taskId: zId, recordIds: z.array(zId).max(50) }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [task] = await d
        .select({ id: tasks.id, projectId: tasks.projectId })
        .from(tasks)
        .where(eq(tasks.id, input.taskId))
        .limit(1);
      if (!task) notFound("Task");
      await requireJobModule(ctx, task.projectId, "task.edit");
      await leafTasks(task.projectId, [task.id]);
      const wanted = Array.from(new Set(input.recordIds));
      if (wanted.length) {
        const found = await d
          .select({ id: readinessRecords.id })
          .from(readinessRecords)
          .where(
            and(
              eq(readinessRecords.projectId, task.projectId),
              inArray(readinessRecords.id, wanted)
            )
          );
        if (found.length !== wanted.length)
          bad("One of those readiness records is not on this job.");
      }
      await d.delete(taskGates).where(eq(taskGates.taskId, task.id));
      if (wanted.length)
        await d
          .insert(taskGates)
          .values(
            wanted.map(recordId => ({
              projectId: task.projectId,
              taskId: task.id,
              recordId,
            }))
          );
      await recomputeWithDownstream(task.projectId);
      return { ok: true };
    }),

  /** Replace the set of tasks one record gates. */
  setRecordTasks: protectedProcedure
    .input(z.object({ id: zId, taskIds: z.array(zId).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const { d, record } = await ownRecord(ctx, input.id);
      const taskIds = await leafTasks(
        record.projectId,
        Array.from(new Set(input.taskIds))
      );
      await d.delete(taskGates).where(eq(taskGates.recordId, record.id));
      if (taskIds.length)
        await d
          .insert(taskGates)
          .values(
            taskIds.map(taskId => ({
              projectId: record.projectId,
              taskId,
              recordId: record.id,
            }))
          );
      await recomputeWithDownstream(record.projectId);
      return { ok: true };
    }),
});
