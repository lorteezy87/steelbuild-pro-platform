import {
  assertNoTaskProduction,
  assertNoTaskProductionHistory,
  lockProductionParent,
} from "../services/taskProductionGuard";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { TASK_KINDS, TASK_STATUSES } from "@shared/domain";
import {
  baselines,
  calendarExceptions,
  calendars,
  checklistItems,
  comments,
  customFieldValues,
  projects,
  sequenceReleases,
  taskAssignments,
  taskDependencies,
  taskGates,
  tasks,
  timeEntries,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { effectivePrivileges } from "../security/access";
import {
  hasJobModuleAccess,
  hasPriv,
  requireJobModule,
  requirePriv,
  resetSec,
  sec,
} from "../security/guard";
import { getCalendar, orgToday } from "../services/calendars";
import {
  getDefs,
  getValues,
  maskFinancial,
  saveValues,
} from "../services/customFields";
import { emit, logActivity } from "../services/events";
import { recomputeWithDownstream } from "../services/recompute";
import { loadReadiness } from "../services/readiness";
import { taskReadiness, type TaskReadiness } from "@shared/readiness";
import {
  bad,
  defined,
  getProjectOr404,
  getTaskOr404,
  zDay,
  zDayOpt,
  zId,
  zText,
} from "./_util";
import {
  enumOf,
  editFields,
  progressFields,
  updateInput,
  siblingsOf,
  renumber,
  subtreeIds,
  isSummaryTask,
  applyProgressRules,
  becomeSummary,
} from "./taskProcedures/shared";
import { dependenciesProcedures } from "./taskProcedures/dependencies";
import { dateContextFor, orBad, plainDateEdit } from "./taskProcedures/dates";
import { durationEdit, startEdit, type DatePatch } from "@shared/taskDates";
import { bulkProcedures } from "./taskProcedures/bulk";
import { importsProcedures } from "./taskProcedures/imports";
import { checklistProcedures } from "./taskProcedures/checklist";

export const tasksRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId);
      const d = await db();
      const p = await getProjectOr404(input.projectId);
      const rows = await d
        .select()
        .from(tasks)
        .where(eq(tasks.projectId, input.projectId))
        .orderBy(asc(tasks.sortOrder), asc(tasks.id));
      const ids = rows.map(r => r.id);
      const deps = ids.length
        ? await d
            .select()
            .from(taskDependencies)
            .where(
              or(
                inArray(taskDependencies.successorId, ids),
                inArray(taskDependencies.predecessorId, ids)
              )
            )
        : [];
      const assigns = ids.length
        ? await d
            .select()
            .from(taskAssignments)
            .where(inArray(taskAssignments.taskId, ids))
        : [];
      const checklist = ids.length
        ? await d
            .select()
            .from(checklistItems)
            .where(inArray(checklistItems.taskId, ids))
        : [];
      const externalIds = deps
        .flatMap(x => [x.predecessorId, x.successorId])
        .filter(x => !ids.includes(x));
      const external = externalIds.length
        ? await d
            .select({
              id: tasks.id,
              name: tasks.name,
              projectId: tasks.projectId,
              startDate: tasks.startDate,
              finishDate: tasks.finishDate,
              projectName: projects.name,
            })
            .from(tasks)
            .innerJoin(projects, eq(projects.id, tasks.projectId))
            .where(inArray(tasks.id, externalIds))
        : [];
      // Links into other jobs are rare; only then is the caller's access to every job loaded.
      const crossJob = external.length ? await sec(ctx) : null;
      let baseline: {
        taskId: number;
        startDate: string | null;
        finishDate: string | null;
      }[] = [];
      if (p.activeBaselineId) {
        const [bl] = await d
          .select()
          .from(baselines)
          .where(eq(baselines.id, p.activeBaselineId))
          .limit(1);
        baseline =
          bl?.taskData.map(t => ({
            taskId: t.taskId,
            startDate: t.startDate,
            finishDate: t.finishDate,
          })) ?? [];
      }
      const fin = await hasPriv(ctx, "project.financials", input.projectId);
      const defs = await getDefs("task", p.projectType);
      const values = await getValues("task", ids);
      const cal = await getCalendar(p.calendarId);
      const calRows = await d.select().from(calendars);
      const calRow =
        calRows.find(c => c.id === p.calendarId) ??
        calRows.find(c => c.isDefault) ??
        calRows[0];
      const holidays = calRow
        ? await d
            .select()
            .from(calendarExceptions)
            .where(eq(calendarExceptions.calendarId, calRow.id))
        : [];
      // Readiness gates per task, rated against today and against what the scheduler says holds each start.
      const ready = await loadReadiness(d, input.projectId);
      const today = await orgToday();
      const gateState: Record<number, TaskReadiness & { recordIds: number[] }> =
        {};
      for (const r of rows) {
        const gates = ready.byTask.get(r.id);
        if (!gates?.length) continue;
        const toStart = !r.startDate
          ? null
          : r.startDate >= today
            ? cal.workDaysBetween(today, r.startDate) - 1
            : -cal.workDaysBetween(r.startDate, today) + 1;
        gateState[r.id] = {
          recordIds: gates.map(g => g.id),
          ...taskReadiness(gates, {
            started: !!r.actualStart || r.percentComplete > 0,
            done: r.percentComplete >= 100,
            summary: r.isSummary,
            driver: r.driver,
            workDaysToStart: toStart,
          }),
        };
      }
      return {
        readiness: { records: ready.records, byTask: gateState },
        tasks: rows.map(r => ({
          ...r,
          budgetCost: fin ? r.budgetCost : null,
          assignments: assigns.filter(a => a.taskId === r.id),
          checklistTotal: checklist.filter(c => c.taskId === r.id).length,
          checklistDone: checklist.filter(c => c.taskId === r.id && c.done)
            .length,
          customFields: maskFinancial(defs, values.get(r.id) ?? {}, fin),
        })),
        dependencies: deps,
        external: external.map(t => {
          if (
            crossJob &&
            hasJobModuleAccess(crossJob) &&
            effectivePrivileges(crossJob, t.projectId).has("project.view")
          ) {
            return { ...t, external: true, restricted: false };
          }
          // Keep the endpoint id for scheduling arrows, but disclose no remote job details.
          return {
            id: t.id,
            external: true,
            restricted: true,
            name: null,
            projectId: null,
            startDate: null,
            finishDate: null,
            projectName: null,
          };
        }),
        baseline,
        customFieldDefs: fin ? defs : defs.filter(x => !x.isFinancial),
        calendar: {
          hoursPerDay: cal.hoursPerDay,
          holidays: holidays
            .filter(h => !h.isWorking)
            .map(h => ({ date: h.date, name: h.name })),
          /** Exceptions that make an otherwise non-working day (e.g. a Saturday) a work day. */
          workingDates: holidays.filter(h => h.isWorking).map(h => h.date),
          workDays: calRow?.workDays ?? [1, 2, 3, 4, 5],
        },
      };
    }),

  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId);
      const d = await db();
      const preds = await d
        .select({
          dep: taskDependencies,
          name: tasks.name,
          wbs: tasks.wbs,
          projectId: tasks.projectId,
        })
        .from(taskDependencies)
        .innerJoin(tasks, eq(tasks.id, taskDependencies.predecessorId))
        .where(eq(taskDependencies.successorId, t.id));
      const succs = await d
        .select({
          dep: taskDependencies,
          name: tasks.name,
          wbs: tasks.wbs,
          projectId: tasks.projectId,
        })
        .from(taskDependencies)
        .innerJoin(tasks, eq(tasks.id, taskDependencies.successorId))
        .where(eq(taskDependencies.predecessorId, t.id));
      // Links into other jobs are rare; only then is the caller's access to every job loaded.
      const crossJob = [...preds, ...succs].some(
        endpoint => endpoint.projectId !== t.projectId
      )
        ? await sec(ctx)
        : null;
      const visibleEndpoint = (endpoint: (typeof preds)[number]) => {
        const external = endpoint.projectId !== t.projectId;
        if (
          !external ||
          (crossJob &&
            hasJobModuleAccess(crossJob) &&
            effectivePrivileges(crossJob, endpoint.projectId).has(
              "project.view"
            ))
        ) {
          return { ...endpoint, external, restricted: false };
        }
        return {
          dep: endpoint.dep,
          external: true,
          restricted: true,
          name: null,
          wbs: null,
          projectId: null,
        };
      };
      const assigns = await d
        .select()
        .from(taskAssignments)
        .where(eq(taskAssignments.taskId, t.id));
      const checklist = await d
        .select()
        .from(checklistItems)
        .where(eq(checklistItems.taskId, t.id))
        .orderBy(asc(checklistItems.sortOrder));
      const fin = await hasPriv(ctx, "project.financials", t.projectId);
      const p = await getProjectOr404(t.projectId);
      const defs = await getDefs("task", p.projectType);
      const cf = (await getValues("task", [t.id])).get(t.id) ?? {};
      const privs = Array.from(
        effectivePrivileges(await sec(ctx), t.projectId)
      );
      const [cc] = await d
        .select({ id: comments.id })
        .from(comments)
        .where(
          and(eq(comments.entityType, "task"), eq(comments.entityId, t.id))
        )
        .limit(1);
      return {
        task: { ...t, budgetCost: fin ? t.budgetCost : null },
        isSummary: await isSummaryTask(t.id),
        predecessors: preds.map(visibleEndpoint),
        successors: succs.map(visibleEndpoint),
        assignments: assigns,
        checklist,
        customFieldDefs: fin ? defs : defs.filter(x => !x.isFinancial),
        customFields: maskFinancial(defs, cf, fin),
        privileges: privs,
        hasComments: !!cc,
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        parentId: zId.nullable().optional(),
        afterId: zId.nullable().optional(),
        name: zText(255).min(1),
        kind: enumOf(TASK_KINDS).default("task"),
        durationDays: z.number().min(0).max(2000).optional(),
        startDate: zDayOpt,
        datesTbd: z.boolean().optional(),
        plannedTons: z.number().min(0).optional(),
        plannedPieces: z.number().int().min(0).optional(),
        location: zText(128).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "task.edit");
      const d = await db();
      const parentId = input.parentId ?? null;
      const sibs = await siblingsOf(input.projectId, parentId);
      const id = await d.transaction(async tx => {
        await lockProductionParent(tx, input.projectId, parentId);
        if (parentId) await becomeSummary(tx, parentId);
        // A task that gains subtasks becomes a summary row: its gates go with its links, the work now lives in the subtasks.
        if (parentId)
          await tx.delete(taskGates).where(eq(taskGates.taskId, parentId));
        // A start before the job start only holds as a fixed date: the scheduler floors everything else at the job start.
        const c = input.startDate
          ? await dateContextFor(
              tx,
              { id: 0, projectId: input.projectId },
              await orgToday()
            )
          : null;
        const start = c ? c.nextWorkDay(input.startDate!) : null;
        const early = !!start && !!c?.floor && start < c.floor;
        const [{ id }] = await tx
          .insert(tasks)
          .values({
            projectId: input.projectId,
            parentId,
            sortOrder: 0,
            name: input.name,
            kind: input.kind,
            durationDays:
              input.kind === "milestone"
                ? 0
                : (input.durationDays ?? (input.kind === "sequence" ? 5 : 1)),
            startDate: input.startDate ?? null,
            constraintType: early ? "mso" : input.startDate ? "snet" : "asap",
            constraintDate: early ? start : (input.startDate ?? null),
            datesTbd: !!input.datesTbd && !input.startDate,
            plannedTons: input.plannedTons ?? 0,
            plannedPieces: input.plannedPieces ?? 0,
            location: input.location ?? null,
            createdBy: ctx.user.id,
          })
          .$returningId();
        return id;
      });
      const order = sibs.map(s => s.id);
      const at = input.afterId ? order.indexOf(input.afterId) : -1;
      if (at >= 0) order.splice(at + 1, 0, id);
      else order.push(id);
      await renumber(order);
      await recomputeWithDownstream(input.projectId);
      await logActivity(ctx, {
        projectId: input.projectId,
        entityType: "task",
        entityId: id,
        action: "create",
        summary: `added ${TASK_KINDS[input.kind as keyof typeof TASK_KINDS].toLowerCase()} "${input.name}"`,
      });
      await emit(ctx, "task", "add", {
        id,
        projectId: input.projectId,
        name: input.name,
      });
      return { id };
    }),

  update: protectedProcedure
    .input(updateInput)
    .mutation(async ({ ctx, input }) => {
      const target = await getTaskOr404(input.id);
      const { id, customFields, expect, ...rest } = input;
      const set: Record<string, unknown> = defined(rest);
      const editKeys = Object.keys(set).filter(k => k in editFields);
      const progKeys = Object.keys(set).filter(k => k in progressFields);
      const hasCustomChanges =
        !!customFields && Object.keys(customFields).length > 0;
      if (!editKeys.length && !progKeys.length && !hasCustomChanges)
        bad("Nothing to update");
      if (editKeys.length || hasCustomChanges)
        await requireJobModule(ctx, target.projectId, "task.edit");
      else {
        const privilege = (await hasPriv(ctx, "task.edit", target.projectId))
          ? "task.edit"
          : "task.progress";
        await requireJobModule(ctx, target.projectId, privilege);
      }
      if ("budgetCost" in set)
        await requirePriv(ctx, "project.financials", target.projectId);
      const today = await orgToday();
      const d = await db();
      const before = await d.transaction(async tx => {
        const [current] = await tx
          .select()
          .from(tasks)
          .where(eq(tasks.id, id))
          .limit(1)
          .for("update");
        if (!current)
          throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
        if (current.projectId !== target.projectId)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Changed by someone else — reload to see the latest",
          });
        for (const [key, value] of Object.entries(expect ?? {})) {
          // Automatic date edits are implemented by constraints / work duration.
          const edited =
            set[key] !== undefined ||
            (key === "startDate" &&
              (set.constraintType !== undefined ||
                set.constraintDate !== undefined ||
                set.actualStart !== undefined)) ||
            (key === "finishDate" &&
              (set.durationDays !== undefined ||
                set.actualFinish !== undefined));
          if (edited && current[key as keyof typeof current] !== value)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Changed by someone else — reload to see the latest",
            });
        }
        if (set.kind !== undefined && set.kind !== current.kind)
          await assertNoTaskProduction(tx, [current.id]);
        if (
          (set.erectedTons !== undefined &&
            set.erectedTons !== current.erectedTons) ||
          (set.erectedPieces !== undefined &&
            set.erectedPieces !== current.erectedPieces)
        ) {
          await assertNoTaskProduction(
            tx,
            [current.id],
            "editing production quantities directly"
          );
        }
        const before = current;
        if (set.kind === "milestone") set.durationDays = 0;
        if (
          set.constraintType &&
          set.constraintType !== "asap" &&
          !(set.constraintDate ?? before.constraintDate)
        ) {
          bad("Pick a constraint date for this constraint type");
        }
        if (set.constraintType === "asap") set.constraintDate = null;
        if (
          set.startDate &&
          set.finishDate &&
          String(set.finishDate) < String(set.startDate)
        )
          bad("Finish is before start");
        await plainDateEdit(tx, before, set, today);
        applyProgressRules(before, set, today);
        // Dates TBD. Typing a date, or recording progress, takes a task off TBD; a started task or a summary row cannot be TBD.
        const willStart =
          !!(set.actualStart === undefined
            ? before.actualStart
            : set.actualStart) ||
          Number(set.percentComplete ?? before.percentComplete) > 0;
        if (set.datesTbd === true) {
          if (before.isSummary)
            bad(
              "Mark the tasks under this summary row TBD; the summary follows them"
            );
          if (willStart)
            bad("This task has started, so its dates cannot be TBD");
        } else if (
          before.datesTbd &&
          set.datesTbd === undefined &&
          (willStart || set.startDate != null || set.constraintDate != null)
        )
          set.datesTbd = false;
        if (
          set.erectedTons !== undefined &&
          before.kind === "sequence" &&
          before.plannedTons > 0 &&
          set.percentComplete === undefined
        ) {
          const pct = Math.min(
            100,
            (Number(set.erectedTons) / before.plannedTons) * 100
          );
          set.percentComplete = Math.round(pct * 10) / 10;
          applyProgressRules(before, set, today);
        }
        if (Object.keys(set).length)
          await tx.update(tasks).set(set).where(eq(tasks.id, id));
        return current;
      });
      if (customFields) {
        await saveValues({
          entityType: "task",
          entityId: id,
          values: customFields,
          base: { ...before, ...set },
          canFinancial: await hasPriv(
            ctx,
            "project.financials",
            before.projectId
          ),
          today,
        });
      }
      await recomputeWithDownstream(before.projectId);
      if (set.status && set.status !== before.status) {
        await logActivity(ctx, {
          projectId: before.projectId,
          entityType: "task",
          entityId: id,
          action: "status",
          summary: `moved "${before.name}" to ${TASK_STATUSES[set.status as keyof typeof TASK_STATUSES]}`,
        });
      } else if (
        set.percentComplete !== undefined &&
        set.percentComplete !== before.percentComplete
      ) {
        await logActivity(ctx, {
          projectId: before.projectId,
          entityType: "task",
          entityId: id,
          action: "progress",
          summary: `updated "${before.name}" to ${Math.round(Number(set.percentComplete))}%`,
        });
      }
      const labels = {
        name: "name",
        startDate: "start",
        finishDate: "finish",
        durationDays: "duration",
        constraintType: "constraint",
        constraintDate: "constraint date",
        actualStart: "actual start",
        actualFinish: "actual finish",
        datesTbd: "dates TBD",
      };
      const scheduleChanges = Object.entries(labels)
        .filter(
          ([key]) =>
            set[key] !== undefined &&
            set[key] !== before[key as keyof typeof before]
        )
        .map(
          ([key, label]) =>
            `${label}: ${String(before[key as keyof typeof before] ?? "none")} → ${String(set[key] ?? "none")}`
        );
      if (scheduleChanges.length)
        await logActivity(ctx, {
          projectId: before.projectId,
          entityType: "task",
          entityId: id,
          action: "update",
          summary: `updated "${before.name}" (${scheduleChanges.join("; ")})`,
        });
      await emit(ctx, "task", "update", {
        id,
        projectId: before.projectId,
        changed: Object.keys(set),
      });
      return { ok: true };
    }),

  /** Gantt drag: move an auto task (via SNET constraint) or shift a manual task. */
  moveDates: protectedProcedure
    .input(
      z.object({
        id: zId,
        startDate: zDay,
        durationDays: z.number().min(0).max(2000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId, "task.edit");
      if (await isSummaryTask(t.id))
        bad("Summary tasks move with their children");
      const d = await db();
      const today = await orgToday();
      const milestone = t.kind === "milestone";
      const dur = milestone ? 0 : (input.durationDays ?? t.durationDays);
      const start = await d.transaction(async tx => {
        const c = await dateContextFor(tx, t, today);
        const day = c.nextWorkDay(input.startDate);
        const patch: DatePatch = {};
        // Stretching a bar keeps its start where it is; writing it back would pin a task its links place.
        if (day !== t.startDate || t.schedulingMode === "manual")
          Object.assign(
            patch,
            orBad(() =>
              startEdit({ ...t, durationDays: dur }, input.startDate, c)
            )
          );
        if (dur !== t.durationDays)
          Object.assign(
            patch,
            orBad(() => durationEdit({ ...t, startDate: day }, dur, c))
          );
        if (Object.keys(patch).length)
          await tx.update(tasks).set(patch).where(eq(tasks.id, t.id));
        return day;
      });
      await recomputeWithDownstream(t.projectId);
      await logActivity(ctx, {
        projectId: t.projectId,
        entityType: "task",
        entityId: t.id,
        action: "move",
        summary: `moved "${t.name}" to start ${start}, duration ${dur} work days${t.schedulingMode === "manual" ? " (manual dates)" : ""}`,
      });
      return { ok: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId, "task.edit");
      const d = await db();
      const ids = await d.transaction(async tx => {
        const nodes = await tx
          .select({ id: tasks.id, parentId: tasks.parentId })
          .from(tasks)
          .where(eq(tasks.projectId, t.projectId))
          .orderBy(asc(tasks.id))
          .for("update");
        const ids = [t.id];
        for (let i = 0; i < ids.length; i++)
          for (const node of nodes)
            if (node.parentId === ids[i] && !ids.includes(node.id))
              ids.push(node.id);
        // All task-linked time writers take these same task locks before touching time_entries.
        const locked = await tx
          .select({ id: tasks.id, projectId: tasks.projectId })
          .from(tasks)
          .where(inArray(tasks.id, ids))
          .orderBy(asc(tasks.id))
          .for("update");
        if (
          !locked.some(row => row.id === t.id && row.projectId === t.projectId)
        )
          throw new TRPCError({ code: "NOT_FOUND", message: "Task not found" });
        const currentIds = locked
          .filter(row => row.projectId === t.projectId)
          .map(row => row.id);
        await assertNoTaskProduction(tx, currentIds);
        await assertNoTaskProductionHistory(tx, currentIds);
        // Count a locking/current read, not TiDB's potentially older transaction snapshot.
        // Expenses are job-level; production references were checked above, then booked time.
        const booked = await tx
          .select({ id: timeEntries.id })
          .from(timeEntries)
          .where(inArray(timeEntries.taskId, currentIds))
          .orderBy(asc(timeEntries.id))
          .for("update");
        const bookedHours = booked.length;
        if (bookedHours > 0)
          bad(
            `${bookedHours} time ${bookedHours === 1 ? "entry is" : "entries are"} booked to this task (or its subtasks) — move ${bookedHours === 1 ? "it" : "them"} to another task before deleting`
          );
        await tx
          .delete(taskDependencies)
          .where(
            or(
              inArray(taskDependencies.successorId, currentIds),
              inArray(taskDependencies.predecessorId, currentIds)
            )
          );
        await tx
          .delete(taskAssignments)
          .where(inArray(taskAssignments.taskId, currentIds));
        await tx
          .delete(checklistItems)
          .where(inArray(checklistItems.taskId, currentIds));
        await tx.delete(taskGates).where(inArray(taskGates.taskId, currentIds));
        await tx
          .delete(sequenceReleases)
          .where(inArray(sequenceReleases.sequenceTaskId, currentIds));
        // Same predicate as deleteValues, but using this transaction rather than a new DB handle.
        await tx
          .delete(customFieldValues)
          .where(
            and(
              eq(customFieldValues.entityType, "task"),
              inArray(customFieldValues.entityId, currentIds)
            )
          );
        // Deliveries, drawing sheets, equipment bookings, workflow items and report crew lines that name
        // one of these tasks are unlinked by the database (ON DELETE SET NULL) as the tasks go.
        await tx.delete(tasks).where(inArray(tasks.id, currentIds));
        return currentIds;
      });
      resetSec(ctx);
      await recomputeWithDownstream(t.projectId);
      await logActivity(ctx, {
        projectId: t.projectId,
        entityType: "task",
        entityId: t.id,
        action: "delete",
        summary: `deleted "${t.name}"${ids.length > 1 ? ` and ${ids.length - 1} subtasks` : ""}`,
      });
      await emit(ctx, "task", "delete", { id: t.id, projectId: t.projectId });
      return { ok: true, deleted: ids.length };
    }),

  /** Reorder / reparent. position = index among the new siblings. */
  move: protectedProcedure
    .input(
      z.object({
        id: zId,
        parentId: zId.nullable(),
        position: z.number().int().min(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId, "task.edit");
      if (input.parentId) {
        const sub = await subtreeIds(t.projectId, t.id);
        if (sub.includes(input.parentId))
          bad("A task cannot be moved under itself");
        const parent = await getTaskOr404(input.parentId);
        if (parent.projectId !== t.projectId)
          bad("Parent is in a different job");
      }
      const d = await db();
      await d.transaction(async tx => {
        await lockProductionParent(tx, t.projectId, input.parentId, [t.id]);
        if (input.parentId) await becomeSummary(tx, input.parentId);
        await tx
          .update(tasks)
          .set({ parentId: input.parentId })
          .where(eq(tasks.id, t.id));
      });
      const sibs = (await siblingsOf(t.projectId, input.parentId))
        .map(s => s.id)
        .filter(x => x !== t.id);
      sibs.splice(Math.min(input.position, sibs.length), 0, t.id);
      await renumber(sibs);
      await recomputeWithDownstream(t.projectId);
      return { ok: true };
    }),

  indent: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId, "task.edit");
      const sibs = await siblingsOf(t.projectId, t.parentId ?? null);
      const idx = sibs.findIndex(s => s.id === t.id);
      if (idx <= 0) bad("Nothing above to indent under");
      const newParent = sibs[idx - 1].id;
      const d = await db();
      const kids = (await siblingsOf(t.projectId, newParent)).map(s => s.id);
      await d.transaction(async tx => {
        await lockProductionParent(tx, t.projectId, newParent, [t.id]);
        await becomeSummary(tx, newParent);
        await tx
          .update(tasks)
          .set({ parentId: newParent })
          .where(eq(tasks.id, t.id));
      });
      await renumber([...kids, t.id]);
      await recomputeWithDownstream(t.projectId);
      return { ok: true };
    }),

  outdent: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const t = await getTaskOr404(input.id);
      await requireJobModule(ctx, t.projectId, "task.edit");
      if (!t.parentId) bad("Already at the top level");
      const parent = await getTaskOr404(t.parentId);
      const d = await db();
      await d.transaction(async tx => {
        await lockProductionParent(tx, t.projectId, parent.parentId ?? null, [
          t.id,
        ]);
        await tx
          .update(tasks)
          .set({ parentId: parent.parentId ?? null })
          .where(eq(tasks.id, t.id));
      });
      const sibs = (await siblingsOf(t.projectId, parent.parentId ?? null))
        .map(s => s.id)
        .filter(x => x !== t.id);
      sibs.splice(sibs.indexOf(parent.id) + 1, 0, t.id);
      await renumber(sibs);
      await recomputeWithDownstream(t.projectId);
      return { ok: true };
    }),
  ...dependenciesProcedures,
  ...bulkProcedures,
  ...importsProcedures,
  ...checklistProcedures,
});
