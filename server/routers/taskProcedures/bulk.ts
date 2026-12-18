import { lockProductionParent } from "../../services/taskProductionGuard";
import { eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import {
  companies,
  crews,
  equipment,
  jobRoles,
  taskAssignments,
  taskDependencies,
  tasks,
  users,
} from "../../../drizzle/schema";
import { protectedProcedure } from "../../_core/trpc";
import { db } from "../../db";
import { requireJobModule, resetSec } from "../../security/guard";
import { getCalendar } from "../../services/calendars";
import { emit, follow, logActivity, notify } from "../../services/events";
import { recomputeWithDownstream } from "../../services/recompute";
import {
  leafIds,
  mergeAssignments,
  planMove,
  planShift,
  resourceKey,
} from "@shared/taskOps";
import { bad, getProjectOr404, getTaskOr404, zId } from "../_util";

/** bulk: spread into tasksRouter; procedure names are part of the API. */
export const bulkProcedures = {
  /* ---------------- Bulk move / shift / assign ---------------- */

  /**
   * Drag-and-drop and "Move to…": move one or more rows (with their subtrees)
   * under `parentId`, placed before `beforeId` (null = end). Relative order kept.
   */
  bulkMove: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        ids: z.array(zId).min(1).max(500),
        parentId: zId.nullable(),
        beforeId: zId.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      const d = await db();
      const nodes = await d
        .select({
          id: tasks.id,
          parentId: tasks.parentId,
          sortOrder: tasks.sortOrder,
          name: tasks.name,
        })
        .from(tasks)
        .where(eq(tasks.projectId, input.projectId));
      const known = new Set(nodes.map(n => n.id));
      if (input.ids.some(id => !known.has(id)))
        bad("Some of those tasks are not in this job");
      if (input.parentId != null && !known.has(input.parentId))
        bad("Target sequence is not in this job");
      const plan = planMove(
        nodes,
        input.ids,
        input.parentId,
        input.beforeId ?? null
      );
      if (!plan.ok) bad(plan.error);
      let removedLinks = 0;
      await d.transaction(async tx => {
        await lockProductionParent(
          tx,
          input.projectId,
          plan.parentId,
          plan.moved
        );
        if (plan.parentId != null) {
          // A task that becomes a summary cannot keep dependencies (same rule as create/move/indent).
          const links = await tx
            .select({ id: taskDependencies.id })
            .from(taskDependencies)
            .where(
              or(
                eq(taskDependencies.successorId, plan.parentId),
                eq(taskDependencies.predecessorId, plan.parentId)
              )
            );
          removedLinks = links.length;
          if (links.length)
            await tx.delete(taskDependencies).where(
              inArray(
                taskDependencies.id,
                links.map(l => l.id)
              )
            );
        }
        await tx
          .update(tasks)
          .set({ parentId: plan.parentId })
          .where(inArray(tasks.id, plan.moved));
        for (let i = 0; i < plan.order.length; i++) {
          await tx
            .update(tasks)
            .set({ sortOrder: i * 10 })
            .where(eq(tasks.id, plan.order[i]));
        }
      });
      await recomputeWithDownstream(input.projectId);
      const byId = new Map(nodes.map(n => [n.id, n]));
      const first = byId.get(plan.moved[0])!;
      const target = plan.parentId != null ? byId.get(plan.parentId) : null;
      const what =
        plan.moved.length === 1
          ? `"${first.name}"`
          : `${plan.moved.length} tasks`;
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "task",
        entityId: first.id,
        action: "move",
        summary: `moved ${what} ${target ? `into "${target.name}"` : "to the top level"}`,
      });
      for (const id of plan.moved)
        await emit(ctx, "task", "update", {
          id,
          projectId: input.projectId,
          changed: ["parentId", "sortOrder"],
        });
      return {
        ok: true,
        moved: plan.moved.length,
        removedLinks,
        parentId: plan.parentId,
      };
    }),

  /**
   * Shift detail tasks (summaries expand to their detail tasks) by N work days.
   * Started / finished tasks keep their actual dates and are skipped.
   */
  shiftDates: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        ids: z.array(zId).min(1).max(500),
        workDays: z.number().int().min(-260).max(260),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      if (!input.workDays) bad("Enter a non-zero number of work days");
      const p = await getProjectOr404(input.projectId);
      const d = await db();
      const rows = await d
        .select()
        .from(tasks)
        .where(eq(tasks.projectId, input.projectId));
      const known = new Set(rows.map(r => r.id));
      if (input.ids.some(id => !known.has(id)))
        bad("Some of those tasks are not in this job");
      const byId = new Map(rows.map(r => [r.id, r]));
      const leaves = leafIds(rows, input.ids).map(id => byId.get(id)!);
      const started = leaves.filter(
        t => !!t.actualStart || t.status === "done" || t.percentComplete >= 100
      );
      const movable = leaves.filter(t => !started.includes(t));
      if (!movable.length)
        bad(
          "Every selected task has already started; actual dates are not shifted"
        );
      const ids = movable.map(t => t.id);
      const deps = await d
        .select({
          predecessorId: taskDependencies.predecessorId,
          successorId: taskDependencies.successorId,
        })
        .from(taskDependencies)
        .where(inArray(taskDependencies.successorId, ids));
      const cal = await getCalendar(p.calendarId);
      const updates = planShift(movable, deps, input.workDays, (date, n) =>
        cal.addWorkDays(date, n)
      );
      await d.transaction(async tx => {
        for (const u of updates)
          if (Object.keys(u.set).length)
            await tx.update(tasks).set(u.set).where(eq(tasks.id, u.id));
      });
      await recomputeWithDownstream(input.projectId);
      const after = new Map(
        (
          await d
            .select({ id: tasks.id, startDate: tasks.startDate })
            .from(tasks)
            .where(inArray(tasks.id, ids))
        ).map(r => [r.id, r.startDate])
      );
      const held = updates.filter(
        u => u.expectedStart && after.get(u.id) !== u.expectedStart
      );
      const n = input.workDays;
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "task",
        entityId: ids[0],
        action: "shift",
        summary: `shifted ${updates.length === 1 ? `"${byId.get(updates[0].id)?.name}"` : `${updates.length} tasks`} ${n > 0 ? "+" : ""}${n} work day${Math.abs(n) === 1 ? "" : "s"}`,
      });
      for (const u of updates)
        if (Object.keys(u.set).length)
          await emit(ctx, "task", "update", {
            id: u.id,
            projectId: input.projectId,
            changed: Object.keys(u.set),
          });
      return {
        ok: true,
        shifted: updates.length,
        skippedStarted: started.length,
        held: held.length,
        heldNames: held
          .slice(0, 3)
          .map(u => byId.get(u.id)?.name ?? `Task ${u.id}`),
      };
    }),

  /**
   * Add / remove / replace people, crew roles and equipment on many tasks.
   * Summary rows expand to their detail tasks (workload counts detail tasks only).
   */
  bulkAssign: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        taskIds: z.array(zId).min(1).max(500),
        mode: z.enum(["add", "remove", "replace"]),
        resources: z
          .array(
            z.object({
              userId: zId.nullable().optional(),
              jobRoleId: zId.nullable().optional(),
              equipmentId: zId.nullable().optional(),
              companyId: zId.nullable().optional(),
              crewId: zId.nullable().optional(),
              allocationPct: z.number().min(1).max(400).default(100),
            })
          )
          .max(20),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      if (input.mode !== "replace" && !input.resources.length)
        bad("Pick at least one person, crew, crew role, equipment or company");
      for (const r of input.resources) {
        if (
          !r.userId &&
          !r.jobRoleId &&
          !r.equipmentId &&
          !r.companyId &&
          !r.crewId
        )
          bad(
            "Each assignment needs a person, a crew, a crew role, equipment or a company"
          );
        if (r.companyId && (r.userId || r.jobRoleId || r.equipmentId))
          bad("A company is assigned on its own line");
        if (
          r.crewId &&
          (r.userId || r.jobRoleId || r.equipmentId || r.companyId)
        )
          bad("A crew is assigned on its own line");
      }
      const d = await db();
      const rows = await d
        .select({
          id: tasks.id,
          parentId: tasks.parentId,
          sortOrder: tasks.sortOrder,
          name: tasks.name,
        })
        .from(tasks)
        .where(eq(tasks.projectId, input.projectId));
      const known = new Set(rows.map(r => r.id));
      if (input.taskIds.some(id => !known.has(id)))
        bad("Some of those tasks are not in this job");
      const targets = leafIds(rows, input.taskIds);
      if (!targets.length) bad("No detail tasks to assign");
      const userIds = input.resources
        .map(r => r.userId)
        .filter((u): u is number => !!u);
      const roleIds = input.resources
        .map(r => r.jobRoleId)
        .filter((u): u is number => !!u);
      const equipIds = input.resources
        .map(r => r.equipmentId)
        .filter((u): u is number => !!u);
      const companyIds = input.resources
        .map(r => r.companyId)
        .filter((u): u is number => !!u);
      const crewIds = input.resources
        .map(r => r.crewId)
        .filter((u): u is number => !!u);
      const [uRows, rRows, eRows, cRows, crewRows] = await Promise.all([
        userIds.length
          ? d
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(inArray(users.id, userIds))
          : [],
        roleIds.length
          ? d
              .select({ id: jobRoles.id, name: jobRoles.name })
              .from(jobRoles)
              .where(inArray(jobRoles.id, roleIds))
          : [],
        equipIds.length
          ? d
              .select({ id: equipment.id, name: equipment.name })
              .from(equipment)
              .where(inArray(equipment.id, equipIds))
          : [],
        companyIds.length
          ? d
              .select({ id: companies.id, name: companies.name })
              .from(companies)
              .where(inArray(companies.id, companyIds))
          : [],
        crewIds.length
          ? d
              .select({ id: crews.id, name: crews.name })
              .from(crews)
              .where(inArray(crews.id, crewIds))
          : [],
      ]);
      if (
        uRows.length !== new Set(userIds).size ||
        rRows.length !== new Set(roleIds).size ||
        eRows.length !== new Set(equipIds).size ||
        cRows.length !== new Set(companyIds).size ||
        crewRows.length !== new Set(crewIds).size
      ) {
        bad(
          "A selected person, crew, crew role, equipment or company no longer exists"
        );
      }
      const existing = await d
        .select()
        .from(taskAssignments)
        .where(inArray(taskAssignments.taskId, targets));
      const sig = (
        list: {
          userId: number | null;
          jobRoleId: number | null;
          equipmentId: number | null;
          companyId?: number | null;
          crewId?: number | null;
          allocationPct: number;
        }[]
      ) =>
        list
          .map(a => `${resourceKey(a)}@${a.allocationPct}`)
          .sort()
          .join("|");
      const changes: {
        taskId: number;
        next: ReturnType<typeof mergeAssignments>;
        addedUsers: number[];
      }[] = [];
      for (const taskId of targets) {
        const cur = existing.filter(a => a.taskId === taskId);
        const next = mergeAssignments(cur, input.resources, input.mode);
        if (next.length > 50) bad("A task can have at most 50 assignments");
        if (sig(cur) === sig(next)) continue;
        const prev = new Set(cur.map(a => a.userId).filter(Boolean));
        changes.push({
          taskId,
          next,
          addedUsers: Array.from(
            new Set(
              next
                .map(a => a.userId)
                .filter((u): u is number => !!u && !prev.has(u))
            )
          ),
        });
      }
      if (changes.length) {
        await d.transaction(async tx => {
          for (const c of changes) {
            await tx
              .delete(taskAssignments)
              .where(eq(taskAssignments.taskId, c.taskId));
            if (c.next.length)
              await tx
                .insert(taskAssignments)
                .values(c.next.map(a => ({ ...a, taskId: c.taskId })));
          }
        });
      }
      const nameOf = new Map(rows.map(r => [r.id, r.name]));
      const perUser = new Map<number, number[]>();
      for (const c of changes)
        for (const u of c.addedUsers)
          perUser.set(u, [...(perUser.get(u) ?? []), c.taskId]);
      const p = await getProjectOr404(input.projectId);
      for (const [u, list] of Array.from(perUser.entries())) {
        for (const taskId of list) await follow("task", taskId, u);
        await notify(
          ctx,
          [u],
          {
            title:
              list.length === 1
                ? `Assigned: ${nameOf.get(list[0])}`
                : `Assigned to ${list.length} tasks on ${p.name}`,
            link:
              list.length === 1
                ? `/jobs/${input.projectId}/schedule?task=${list[0]}`
                : `/jobs/${input.projectId}/tasks`,
          },
          "assignment"
        );
      }
      resetSec(ctx);
      if (changes.length) {
        await recomputeWithDownstream(input.projectId);
        const labels = [
          ...uRows,
          ...crewRows,
          ...rRows,
          ...eRows,
          ...cRows,
        ].map(x => x.name ?? "resource");
        const who =
          input.mode === "replace" && !labels.length
            ? "all resources"
            : labels.slice(0, 3).join(", ") +
              (labels.length > 3 ? ` +${labels.length - 3}` : "");
        const verb =
          input.mode === "remove"
            ? `removed ${who} from`
            : input.mode === "replace"
              ? `set ${who} on`
              : `assigned ${who} to`;
        await logActivity(ctx, {
          projectId: input.projectId,
          entityType: "task",
          entityId: changes[0].taskId,
          action: "assign",
          summary: `${verb} ${changes.length === 1 ? `"${nameOf.get(changes[0].taskId)}"` : `${changes.length} tasks`}`,
        });
        for (const c of changes)
          await emit(ctx, "task", "update", {
            id: c.taskId,
            projectId: input.projectId,
            changed: ["assignments"],
          });
      }
      return { ok: true, tasks: targets.length, changed: changes.length };
    }),

  /* ---------------- Assignments ---------------- */
  setAssignments: protectedProcedure
    .input(
      z.object({
        taskId: zId,
        assignments: z
          .array(
            z.object({
              userId: zId.nullable().optional(),
              jobRoleId: zId.nullable().optional(),
              equipmentId: zId.nullable().optional(),
              companyId: zId.nullable().optional(),
              crewId: zId.nullable().optional(),
              allocationPct: z.number().min(1).max(400).default(100),
            })
          )
          .max(50),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.taskId);
      await requireJobModule(ctx, t.projectId, "task.edit");
      for (const a of input.assignments) {
        if (
          !a.userId &&
          !a.jobRoleId &&
          !a.equipmentId &&
          !a.companyId &&
          !a.crewId
        )
          bad(
            "Each assignment needs a person, a crew, a job role, equipment or a company"
          );
        if (a.companyId && (a.userId || a.jobRoleId || a.equipmentId))
          bad("A company is assigned on its own line");
        if (
          a.crewId &&
          (a.userId || a.jobRoleId || a.equipmentId || a.companyId)
        )
          bad("A crew is assigned on its own line");
      }
      // The same person, crew or resource twice on one task would be counted twice.
      const lines = mergeAssignments([], input.assignments, "replace");
      const d = await db();
      const wantedCrews = Array.from(
        new Set(lines.map(a => a.crewId).filter((c): c is number => !!c))
      );
      if (wantedCrews.length) {
        const found = await d
          .select({ id: crews.id })
          .from(crews)
          .where(inArray(crews.id, wantedCrews));
        if (found.length !== wantedCrews.length)
          bad("A selected crew no longer exists");
      }
      const wanted = Array.from(
        new Set(
          input.assignments
            .map(a => a.companyId)
            .filter((c): c is number => !!c)
        )
      );
      if (wanted.length) {
        const found = await d
          .select({ id: companies.id })
          .from(companies)
          .where(inArray(companies.id, wanted));
        if (found.length !== wanted.length)
          bad("A selected company no longer exists");
      }
      const before = await d
        .select()
        .from(taskAssignments)
        .where(eq(taskAssignments.taskId, t.id));
      await d.delete(taskAssignments).where(eq(taskAssignments.taskId, t.id));
      if (lines.length) {
        await d.insert(taskAssignments).values(
          lines.map(a => ({
            taskId: t.id,
            userId: a.userId,
            jobRoleId: a.jobRoleId,
            equipmentId: a.equipmentId,
            companyId: a.companyId ?? null,
            crewId: a.crewId ?? null,
            allocationPct: a.allocationPct,
          }))
        );
      }
      const prevUsers = new Set(before.map(b => b.userId).filter(Boolean));
      const added = input.assignments
        .map(a => a.userId)
        .filter((u): u is number => !!u && !prevUsers.has(u));
      for (const u of added) await follow("task", t.id, u);
      await notify(
        ctx,
        added,
        {
          title: `Assigned: ${t.name}`,
          link: `/jobs/${t.projectId}/schedule?task=${t.id}`,
        },
        "assignment"
      );
      resetSec(ctx);
      await recomputeWithDownstream(t.projectId);
      return { ok: true };
    }),
};
