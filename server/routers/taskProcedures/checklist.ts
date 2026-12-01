import { and, eq, inArray, ne } from "drizzle-orm";
import { filterTaskSearch } from "@shared/taskSearch";
import { z } from "zod";
import {
  checklistItems,
  projects,
  taskAssignments,
  tasks,
} from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import {
  financialChecker,
  hasJobModuleAccess,
  requireJobModule,
  sec,
  visibleProjects,
} from "../../security/guard";
import { bad, getTaskOr404, zId, zText } from "../_util";

/** checklist: spread into tasksRouter; procedure names are part of the API. */
export const checklistProcedures = {
  /* ---------------- Checklist ---------------- */
  addChecklist: protectedProcedure
    .input(z.object({ taskId: zId, text: zText(500).min(1) }))
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.taskId);
      await requireJobModule(ctx, t.projectId, "task.progress");
      const d = await db();
      const existing = await d
        .select({ id: checklistItems.id })
        .from(checklistItems)
        .where(eq(checklistItems.taskId, t.id));
      await d
        .insert(checklistItems)
        .values({ taskId: t.id, text: input.text, sortOrder: existing.length });
      return { ok: true };
    }),
  toggleChecklist: protectedProcedure
    .input(z.object({ id: zId, done: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [c] = await d
        .select()
        .from(checklistItems)
        .where(eq(checklistItems.id, input.id))
        .limit(1);
      if (!c) bad("Checklist item not found");
      const t = await getTaskOr404(c.taskId);
      await requireJobModule(ctx, t.projectId, "task.progress");
      await d
        .update(checklistItems)
        .set({ done: input.done })
        .where(eq(checklistItems.id, input.id));
      return { ok: true };
    }),
  removeChecklist: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [c] = await d
        .select()
        .from(checklistItems)
        .where(eq(checklistItems.id, input.id))
        .limit(1);
      if (!c) return { ok: true };
      const t = await getTaskOr404(c.taskId);
      await requireJobModule(ctx, t.projectId, "task.progress");
      await d.delete(checklistItems).where(eq(checklistItems.id, input.id));
      return { ok: true };
    }),

  /* ---------------- My work ---------------- */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    if (!hasJobModuleAccess(s)) return [];
    const fin = financialChecker(s);
    const d = await db();
    const visible = await visibleProjects(ctx);
    const rows = await d
      .select({
        task: tasks,
        projectName: projects.name,
        projectCode: projects.code,
        allocationPct: taskAssignments.allocationPct,
      })
      .from(taskAssignments)
      .innerJoin(tasks, eq(tasks.id, taskAssignments.taskId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          eq(taskAssignments.userId, ctx.user.id),
          ne(tasks.status, "done"),
          eq(projects.state, "active")
        )
      );
    return rows
      .filter(r => visible.includes(r.task.projectId))
      .map(r => ({
        ...r,
        task: {
          ...r.task,
          budgetCost: fin(r.task.projectId) ? r.task.budgetCost : null,
        },
      }));
  }),

  /** Search task modules across visible jobs. Timesheet-only names come from time.week. */
  search: protectedProcedure
    .input(
      z.object({
        q: z.string().max(100),
        projectId: zId.optional(),
        leavesOnly: z.boolean().default(true),
        limit: z.number().int().min(1).max(1000).default(50),
      })
    )
    .query(async ({ ctx, input }) => {
      if (input.projectId) await requireJobModule(ctx, input.projectId);
      else if (!hasJobModuleAccess(await sec(ctx))) return [];
      const d = await db();
      const visible = await visibleProjects(ctx);
      if (!visible.length) return [];
      const ids = input.projectId
        ? visible.filter(v => v === input.projectId)
        : visible;
      if (!ids.length) return [];
      const rows = await d
        .select({
          id: tasks.id,
          name: tasks.name,
          wbs: tasks.wbs,
          projectId: tasks.projectId,
          isSummary: tasks.isSummary,
          kind: tasks.kind,
          projectName: projects.name,
          projectCode: projects.code,
        })
        .from(tasks)
        .innerJoin(projects, eq(projects.id, tasks.projectId))
        .where(inArray(tasks.projectId, ids))
        .limit(2000);
      return filterTaskSearch(rows, input.q, input.leavesOnly, input.limit);
    }),
};
