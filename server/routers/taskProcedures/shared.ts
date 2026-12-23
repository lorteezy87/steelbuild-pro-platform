import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import {
  CONSTRAINT_TYPES,
  PRIORITIES,
  TASK_KINDS,
  TASK_STATUSES,
} from "@shared/domain";
import { taskDependencies, tasks } from "../../../drizzle/schema";
import type { ReportTx } from "../../services/dailyPosting";
import { db } from "../../db";
import { zDay, zId, zText } from "../_util";
export const enumOf = <T extends Record<string, string>>(o: T) =>
  z.enum(Object.keys(o) as [string, ...string[]]);

export const editFields = {
  name: zText(255).min(1),
  description: z.string().max(20000).nullable(),
  kind: enumOf(TASK_KINDS),
  priority: enumOf(PRIORITIES),
  schedulingMode: z.enum(["auto", "manual"]),
  datesTbd: z.boolean(),
  constraintType: enumOf(CONSTRAINT_TYPES),
  constraintDate: zDay.nullable(),
  startDate: zDay.nullable(),
  finishDate: zDay.nullable(),
  durationDays: z.number().min(0).max(2000),
  effortHours: z.number().min(0).max(100000),
  budgetCost: z.number().min(0),
  location: zText(128).nullable(),
  plannedTons: z.number().min(0),
  plannedPieces: z.number().int().min(0),
};
export const progressFields = {
  status: enumOf(TASK_STATUSES),
  percentComplete: z.number().min(0).max(100),
  actualStart: zDay.nullable(),
  actualFinish: zDay.nullable(),
  erectedTons: z.number().min(0),
  erectedPieces: z.number().int().min(0),
};

export const updateInput = z
  .object({
    id: zId,
    customFields: z.record(z.string(), z.unknown()).optional(),
    // Optional for existing callers; values are those displayed when the edit began.
    expect: z
      .object({
        name: z.string().optional(),
        durationDays: z.number().optional(),
        startDate: zDay.nullable().optional(),
        finishDate: zDay.nullable().optional(),
        percentComplete: z.number().optional(),
      })
      .optional(),
  })
  .extend(
    Object.fromEntries(
      Object.entries({ ...editFields, ...progressFields }).map(([k, v]) => [
        k,
        v.optional(),
      ])
    ) as {
      [K in
        | keyof typeof editFields
        | keyof typeof progressFields]: z.ZodOptional<
        (typeof editFields & typeof progressFields)[K]
      >;
    }
  );

export async function siblingsOf(projectId: number, parentId: number | null) {
  const d = await db();
  const all = await d
    .select({
      id: tasks.id,
      parentId: tasks.parentId,
      sortOrder: tasks.sortOrder,
    })
    .from(tasks)
    .where(eq(tasks.projectId, projectId));
  return all
    .filter(t => (t.parentId ?? null) === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}

export async function renumber(ids: number[]) {
  const d = await db();
  for (let i = 0; i < ids.length; i++)
    await d
      .update(tasks)
      .set({ sortOrder: i * 10 })
      .where(eq(tasks.id, ids[i]));
}

export async function subtreeIds(projectId: number, rootId: number) {
  const d = await db();
  const all = await d
    .select({ id: tasks.id, parentId: tasks.parentId })
    .from(tasks)
    .where(eq(tasks.projectId, projectId));
  const out = [rootId];
  for (let i = 0; i < out.length; i++)
    for (const t of all) if (t.parentId === out[i]) out.push(t.id);
  return out;
}

export async function isSummaryTask(taskId: number) {
  const d = await db();
  const kids = await d
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.parentId, taskId))
    .limit(1);
  return kids.length > 0;
}

/** Couple status / % complete / actual dates the way field crews expect. */
export function applyProgressRules(
  before: typeof tasks.$inferSelect,
  set: Record<string, unknown>,
  today: string
) {
  if (set.status === "done" && set.percentComplete === undefined)
    set.percentComplete = 100;
  if (typeof set.percentComplete === "number") {
    const pct = set.percentComplete;
    if (pct >= 100) {
      if (set.status === undefined) set.status = "done";
      if (!before.actualFinish && set.actualFinish === undefined)
        set.actualFinish = today;
    } else if (pct > 0 && (set.status ?? before.status) === "not_started")
      set.status = "in_progress";
    if (pct > 0 && !before.actualStart && set.actualStart === undefined) {
      set.actualStart =
        before.startDate && before.startDate < today ? before.startDate : today;
    }
    if (pct < 100 && before.actualFinish && set.actualFinish === undefined)
      set.actualFinish = null;
    if (pct > 0 && pct < 100 && before.status === "done" && !set.status)
      set.status = "in_progress";
    // Progress taken back to zero: the task has not started. An actual start left behind would pin its dates for good.
    if (pct === 0 && before.percentComplete > 0) {
      if (before.actualStart && set.actualStart === undefined)
        set.actualStart = null;
      if (["in_progress", "done"].includes(before.status) && !set.status)
        set.status = "not_started";
    }
  }
  if (
    set.status === "not_started" &&
    before.actualStart &&
    set.actualStart === undefined &&
    !Number(set.percentComplete ?? before.percentComplete)
  )
    set.actualStart = null;
  if (
    set.status === "in_progress" &&
    !before.actualStart &&
    set.actualStart === undefined
  )
    set.actualStart = today;
}

/**
 * A task that gains subtasks becomes a summary row. It cannot keep links (dates roll up from the subtasks), and a
 * milestone has to become a task or its subtasks would carry no weight in the rollup. Returns the links removed.
 */
export async function becomeSummary(
  tx: ReportTx,
  parentId: number
): Promise<number> {
  const links = await tx
    .select({ id: taskDependencies.id })
    .from(taskDependencies)
    .where(
      or(
        eq(taskDependencies.successorId, parentId),
        eq(taskDependencies.predecessorId, parentId)
      )
    );
  if (links.length)
    await tx.delete(taskDependencies).where(
      inArray(
        taskDependencies.id,
        links.map(l => l.id)
      )
    );
  await tx
    .update(tasks)
    .set({ kind: "task" })
    .where(and(eq(tasks.id, parentId), eq(tasks.kind, "milestone")));
  return links.length;
}
