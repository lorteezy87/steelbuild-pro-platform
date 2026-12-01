import { lockProductionParent } from "../../services/taskProductionGuard";
import { z } from "zod";
import { DEP_TYPES } from "@shared/domain";
import {
  readinessRecords,
  taskDependencies,
  taskGates,
  tasks,
} from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { findCycle } from "../../engine/scheduler";
import { requireJobModule } from "../../security/guard";
import { logActivity } from "../../services/events";
import { recomputeWithDownstream } from "../../services/recompute";
import { steelPackage } from "@shared/predecessors";
import { bad, zDay, zId, zText } from "../_util";
import { enumOf, siblingsOf, renumber } from "./shared";

/** imports: spread into tasksRouter; procedure names are part of the API. */
export const importsProcedures = {
  /** Insert a typical steel package (one erection sequence) at the end of the job: a summary row, its tasks and links, and a site-readiness record gating Erection. */
  insertPackage: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        seq: zText(60).min(1),
        area: zText(80).optional(),
        joists: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      const d = await db();
      const pack = steelPackage(input);
      const top = await siblingsOf(input.projectId, null);
      const ids = await d.transaction(async tx => {
        await lockProductionParent(tx, input.projectId, null);
        const [{ id: summaryId }] = await tx
          .insert(tasks)
          .values({
            projectId: input.projectId,
            parentId: null,
            sortOrder: (top.length + 1) * 10 + 5,
            name: pack.summary,
            kind: "task",
            durationDays: 1,
            createdBy: ctx.user.id,
          })
          .$returningId();
        const byKey = new Map<string, number>();
        let sort = 0;
        for (const t of pack.tasks) {
          const [{ id }] = await tx
            .insert(tasks)
            .values({
              projectId: input.projectId,
              parentId: summaryId,
              sortOrder: (sort += 10),
              name: t.name,
              kind: t.kind,
              durationDays: t.durationDays,
              createdBy: ctx.user.id,
            })
            .$returningId();
          byKey.set(t.key, id);
        }
        await tx.insert(taskDependencies).values(
          pack.links.map(l => ({
            predecessorId: byKey.get(l.from)!,
            successorId: byKey.get(l.to)!,
            type: l.type,
            lagDays: l.lagDays,
          }))
        );
        const [{ id: recordId }] = await tx
          .insert(readinessRecords)
          .values({
            projectId: input.projectId,
            kind: "site",
            ref: pack.siteRecord.ref,
            status: "open",
            linkType: "none",
            createdBy: ctx.user.id,
          })
          .$returningId();
        await tx.insert(taskGates).values({
          projectId: input.projectId,
          taskId: byKey.get(pack.siteRecord.gates)!,
          recordId,
        });
        return { summaryId, taskIds: Array.from(byKey.values()), recordId };
      });
      await renumber([...top.map(t => t.id), ids.summaryId]);
      await recomputeWithDownstream(input.projectId);
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "task",
        entityId: ids.summaryId,
        action: "create",
        summary: `inserted steel package "${pack.summary}" (${pack.tasks.length} tasks)`,
      });
      return ids;
    }),

  /**
   * Import a schedule read from a file (MS Project XML). Everything is added under one new summary row at the end of the
   * job, so an import can be looked over, and removed, as a unit. Existing tasks are not touched.
   */
  importSchedule: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        name: zText(120).min(1),
        tasks: z
          .array(
            z.object({
              key: z.string().min(1).max(40),
              parentKey: z.string().max(40).nullable(),
              name: zText(255).min(1),
              kind: z.enum(["task", "milestone"]),
              durationDays: z.number().min(0).max(2000),
              constraintType: z.enum(["asap", "snet", "mso", "fnlt"]),
              constraintDate: zDay.nullable(),
              percentComplete: z.number().min(0).max(100),
            })
          )
          .min(1)
          .max(2000),
        links: z
          .array(
            z.object({
              from: z.string().max(40),
              to: z.string().max(40),
              type: enumOf(DEP_TYPES),
              lagDays: z.number().min(-365).max(365),
            })
          )
          .max(6000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      const keys = new Set(input.tasks.map(t => t.key));
      if (keys.size !== input.tasks.length)
        bad("The file lists the same task twice");
      const seen = new Set<string>();
      for (const t of input.tasks) {
        // A parent must come before its children, which also rules out a task being its own ancestor.
        if (t.parentKey != null && !seen.has(t.parentKey))
          bad(`"${t.name}" is listed before the summary row it belongs to`);
        seen.add(t.key);
      }
      const parents = new Set(
        input.tasks.map(t => t.parentKey).filter((k): k is string => !!k)
      );
      for (const l of input.links) {
        if (!keys.has(l.from) || !keys.has(l.to) || l.from === l.to)
          bad("A link points at a task that is not in the file");
        if (parents.has(l.from) || parents.has(l.to))
          bad("Link the detail tasks, not summary tasks");
      }
      const index = new Map(input.tasks.map((t, i) => [t.key, i + 1]));
      if (
        findCycle(
          input.links.map(l => ({
            predecessorId: index.get(l.from)!,
            successorId: index.get(l.to)!,
            type: l.type,
            lagDays: l.lagDays,
          }))
        )
      )
        bad(
          "The file's links form a loop; fix it in the source schedule and export again"
        );
      const d = await db();
      const top = await siblingsOf(input.projectId, null);
      const summaryId = await d.transaction(async tx => {
        await lockProductionParent(tx, input.projectId, null);
        const [{ id: rootId }] = await tx
          .insert(tasks)
          .values({
            projectId: input.projectId,
            parentId: null,
            sortOrder: (top.length + 1) * 10 + 5,
            name: `Imported: ${input.name}`,
            kind: "task",
            durationDays: 1,
            createdBy: ctx.user.id,
          })
          .$returningId();
        const ids = new Map<string, number>();
        let sort = 0;
        for (const t of input.tasks) {
          const leaf = !parents.has(t.key);
          const [{ id }] = await tx
            .insert(tasks)
            .values({
              projectId: input.projectId,
              parentId: t.parentKey ? ids.get(t.parentKey)! : rootId,
              sortOrder: (sort += 10),
              name: t.name,
              kind: leaf ? t.kind : "task",
              durationDays: leaf
                ? t.kind === "milestone"
                  ? 0
                  : t.durationDays
                : 1,
              constraintType: leaf ? t.constraintType : "asap",
              constraintDate: leaf ? t.constraintDate : null,
              percentComplete: leaf ? t.percentComplete : 0,
              createdBy: ctx.user.id,
            })
            .$returningId();
          ids.set(t.key, id);
        }
        for (let i = 0; i < input.links.length; i += 500) {
          await tx.insert(taskDependencies).values(
            input.links.slice(i, i + 500).map(l => ({
              predecessorId: ids.get(l.from)!,
              successorId: ids.get(l.to)!,
              type: l.type,
              lagDays: l.lagDays,
            }))
          );
        }
        return rootId;
      });
      await renumber([...top.map(t => t.id), summaryId]);
      await recomputeWithDownstream(input.projectId);
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "task",
        entityId: summaryId,
        action: "create",
        summary: `imported schedule "${input.name}" (${input.tasks.length} tasks, ${input.links.length} links)`,
      });
      return {
        summaryId,
        tasks: input.tasks.length,
        links: input.links.length,
      };
    }),
};
