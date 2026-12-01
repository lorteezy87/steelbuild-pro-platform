import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { DEP_TYPES } from "@shared/domain";
import { taskDependencies, tasks } from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { findCycle } from "../../engine/scheduler";
import { requireJobModule } from "../../security/guard";
import { recomputeWithDownstream } from "../../services/recompute";
import { bad, getTaskOr404, zId } from "../_util";
import { enumOf, isSummaryTask } from "./shared";

/** dependencies: spread into tasksRouter; procedure names are part of the API. */
export const dependenciesProcedures = {
  /* ---------------- Dependencies ---------------- */
  addDependency: protectedProcedure
    .input(
      z.object({
        predecessorId: zId,
        successorId: zId,
        type: enumOf(DEP_TYPES).default("FS"),
        lagDays: z.number().min(-365).max(365).default(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.predecessorId === input.successorId)
        bad("A task cannot depend on itself");
      const succ = await getTaskOr404(input.successorId);
      const pred = await getTaskOr404(input.predecessorId);
      await requireJobModule(ctx, succ.projectId, "task.edit");
      await requireJobModule(ctx, pred.projectId);
      if ((await isSummaryTask(succ.id)) || (await isSummaryTask(pred.id))) {
        bad("Link the detail tasks, not summary tasks");
      }
      const d = await db();
      const all = await d.select().from(taskDependencies);
      if (
        all.some(
          x =>
            x.predecessorId === input.predecessorId &&
            x.successorId === input.successorId
        )
      ) {
        bad("These tasks are already linked");
      }
      const cycle = findCycle([
        ...all.map(x => ({
          predecessorId: x.predecessorId,
          successorId: x.successorId,
          type: x.type,
          lagDays: x.lagDays,
        })),
        { ...input },
      ]);
      if (cycle) bad("That link would create a loop in the schedule");
      await d.insert(taskDependencies).values(input);
      await recomputeWithDownstream(succ.projectId);
      if (pred.projectId !== succ.projectId)
        await recomputeWithDownstream(pred.projectId);
      return { ok: true };
    }),

  /**
   * Replace a task's predecessors on its own job in one step (the Predecessors column). Links from other jobs are kept.
   * Nothing is changed unless the whole new set is valid.
   */
  setPredecessors: protectedProcedure
    .input(
      z.object({
        taskId: zId,
        preds: z
          .array(
            z.object({
              predecessorId: zId,
              type: enumOf(DEP_TYPES).default("FS"),
              lagDays: z.number().min(-365).max(365).default(0),
            })
          )
          .max(50),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const succ = await getTaskOr404(input.taskId);
      await requireJobModule(ctx, succ.projectId, "task.edit");
      if (await isSummaryTask(succ.id))
        bad("Link the detail tasks, not summary tasks");
      const d = await db();
      const wanted = new Map(input.preds.map(p => [p.predecessorId, p]));
      if (wanted.has(succ.id)) bad("A task cannot depend on itself");
      const ids = Array.from(wanted.keys());
      const found = ids.length
        ? await d
            .select({
              id: tasks.id,
              projectId: tasks.projectId,
              isSummary: tasks.isSummary,
            })
            .from(tasks)
            .where(inArray(tasks.id, ids))
        : [];
      if (
        found.length !== ids.length ||
        found.some(t => t.projectId !== succ.projectId)
      )
        bad("One of those tasks is not on this job");
      for (const t of found)
        if (t.isSummary || (await isSummaryTask(t.id)))
          bad("Link the detail tasks, not summary tasks");
      const all = await d.select().from(taskDependencies);
      const sameJob = new Set(
        (
          await d
            .select({ id: tasks.id })
            .from(tasks)
            .where(eq(tasks.projectId, succ.projectId))
        ).map(t => t.id)
      );
      // Links into this task from its own job are replaced; everything else stays as it is.
      const kept = all.filter(
        x => !(x.successorId === succ.id && sameJob.has(x.predecessorId))
      );
      const next = [
        ...kept.map(x => ({
          predecessorId: x.predecessorId,
          successorId: x.successorId,
          type: x.type,
          lagDays: x.lagDays,
        })),
        ...input.preds.map(p => ({
          predecessorId: p.predecessorId,
          successorId: succ.id,
          type: p.type,
          lagDays: p.lagDays,
        })),
      ];
      if (findCycle(next))
        bad("Those links would create a loop in the schedule");
      const before = all.filter(
        x => x.successorId === succ.id && sameJob.has(x.predecessorId)
      );
      await d.transaction(async tx => {
        if (before.length)
          await tx.delete(taskDependencies).where(
            inArray(
              taskDependencies.id,
              before.map(x => x.id)
            )
          );
        if (input.preds.length)
          await tx.insert(taskDependencies).values(
            input.preds.map(p => ({
              predecessorId: p.predecessorId,
              successorId: succ.id,
              type: p.type,
              lagDays: p.lagDays,
            }))
          );
      });
      await recomputeWithDownstream(succ.projectId);
      return {
        ok: true,
        previous: before.map(x => ({
          predecessorId: x.predecessorId,
          type: x.type,
          lagDays: x.lagDays,
        })),
      };
    }),

  updateDependency: protectedProcedure
    .input(
      z.object({
        id: zId,
        type: enumOf(DEP_TYPES),
        lagDays: z.number().min(-365).max(365),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [dep] = await d
        .select()
        .from(taskDependencies)
        .where(eq(taskDependencies.id, input.id))
        .limit(1);
      if (!dep) bad("Link not found");
      const succ = await getTaskOr404(dep.successorId);
      await requireJobModule(ctx, succ.projectId, "task.edit");
      await d
        .update(taskDependencies)
        .set({ type: input.type, lagDays: input.lagDays })
        .where(eq(taskDependencies.id, input.id));
      await recomputeWithDownstream(succ.projectId);
      return { ok: true };
    }),

  removeDependency: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const d = await db();
      const [dep] = await d
        .select()
        .from(taskDependencies)
        .where(eq(taskDependencies.id, input.id))
        .limit(1);
      if (!dep) return { ok: true };
      const succ = await getTaskOr404(dep.successorId);
      await requireJobModule(ctx, succ.projectId, "task.edit");
      await d.delete(taskDependencies).where(eq(taskDependencies.id, input.id));
      await recomputeWithDownstream(succ.projectId);
      return { ok: true };
    }),
};
