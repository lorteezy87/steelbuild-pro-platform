import { and, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { deliveryRisk } from "@shared/delivery";
import {
  companies,
  deliveries,
  projectCompanies,
  projects,
  tasks,
  timeEntries,
  users,
  wfApps,
  wfItems,
  wfStates,
} from "../../drizzle/schema";
import { createCallerFactory, protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { addCalendarDays, parseDay } from "../engine/calendar";
import { effectivePrivileges } from "../security/access";
import { hasJobModuleAccess, hasPriv, sec } from "../security/guard";
import { orgToday } from "../services/calendars";
import { itemLabel } from "../services/wf";
import { TRPCError } from "@trpc/server";
import { collabRouter } from "./collab";
import { dailyReportsRouter } from "./dailyReports";
import { wfRouter } from "./wf";
import { zId } from "./_util";
const dailyCaller = createCallerFactory(dailyReportsRouter);
const logCaller = createCallerFactory(wfRouter);
const collabCaller = createCallerFactory(collabRouter);
/** Read-only composition: base reads retain their existing permissions and financial masking. */
export const printRouter = router({
  daily: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const data = await dailyCaller(ctx).get(input);
      const report = data.report;
      const d = await db();
      const [project] = await d
        .select({
          id: projects.id,
          code: projects.code,
          name: projects.name,
          siteAddress: projects.siteAddress,
        })
        .from(projects)
        .where(eq(projects.id, report.projectId))
        .limit(1);
      const attachments = await collabCaller(ctx).documents({
        projectId: report.projectId,
        entityType: "dailyReport",
        entityId: report.id,
      });
      const received = await d
        .select({
          id: deliveries.id,
          loadNumber: deliveries.loadNumber,
          status: deliveries.status,
          tons: deliveries.tons,
          pieces: deliveries.pieces,
          ticketNumber: deliveries.ticketNumber,
          shortageNotes: deliveries.shortageNotes,
        })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.projectId, report.projectId),
            eq(deliveries.receivedDate, report.reportDate)
          )
        );
      const tids = [
        ...new Set(
          [
            ...data.crew.map(c => c.taskId),
            ...data.progress.map(p => p.taskId),
          ].filter((id): id is number => id != null)
        ),
      ];
      const taskNames = tids.length
        ? await d
            .select({ id: tasks.id, name: tasks.name, wbs: tasks.wbs })
            .from(tasks)
            .where(
              and(
                eq(tasks.projectId, report.projectId),
                inArray(tasks.id, tids)
              )
            )
        : [];
      return {
        ...data,
        project: project ?? null,
        attachments,
        received,
        taskNames,
      };
    }),
  log: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const data = await logCaller(ctx).get(input);
      const collab = collabCaller(ctx);
      const comments = await collab.comments({
        entityType: "logItem",
        entityId: data.item.id,
      });
      // Documents are job-module data. Logs-only viewers retain log printing but cannot escalate into documents.
      const canAttachments =
        data.item.projectId != null &&
        hasJobModuleAccess(await sec(ctx)) &&
        (await hasPriv(ctx, "project.view", data.item.projectId));
      const attachments = canAttachments
        ? await collab.documents({
            projectId: data.item.projectId!,
            entityType: "logItem",
            entityId: data.item.id,
          })
        : [];
      const ids = [
        ...new Set(
          [data.item.requestorId, data.item.assigneeId].filter(
            (id): id is number => id != null
          )
        ),
      ];
      const d = await db();
      const names = ids.length
        ? await d
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, ids))
        : [];
      const gc = data.item.projectId
        ? ((
            await d
              .select({ name: companies.name })
              .from(projectCompanies)
              .innerJoin(
                companies,
                eq(companies.id, projectCompanies.companyId)
              )
              .where(
                and(
                  eq(projectCompanies.projectId, data.item.projectId),
                  eq(projectCompanies.role, "gc")
                )
              )
              .limit(1)
          )[0]?.name ?? null)
        : null;
      // Log photos follow log access (not the job documents module), so a logs-only viewer still prints them.
      const photos = data.item.projectId
        ? (await logCaller(ctx).photos({ itemId: data.item.id })).photos.map(
            ({ canRemove: _c, ...p }) => p
          )
        : [];
      const photoIds = new Set(photos.map(p => p.id));
      return {
        ...data,
        comments,
        attachments: attachments.filter(a => !photoIds.has(a.id)),
        photos,
        canAttachments,
        names,
        gc,
      };
    }),

  /**
   * Field-coordination brief: a one-page handoff for the foreman — what is landing, what the schedule
   * needs, what is still open, and the milestones ahead, over a short window (default two weeks).
   */
  fieldBrief: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        days: z.number().int().min(1).max(60).default(14),
      })
    )
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      if (
        !hasJobModuleAccess(s) ||
        !(await hasPriv(ctx, "project.view", input.projectId))
      )
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "No access to this job.",
        });
      const d = await db();
      const today = await orgToday();
      const to = addCalendarDays(today, input.days);
      const pid = input.projectId;

      const [project] = await d
        .select({
          id: projects.id,
          code: projects.code,
          name: projects.name,
          siteAddress: projects.siteAddress,
          managerId: projects.managerId,
        })
        .from(projects)
        .where(eq(projects.id, pid))
        .limit(1);
      if (!project)
        throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
      const manager = project.managerId
        ? ((
            await d
              .select({ name: users.name })
              .from(users)
              .where(eq(users.id, project.managerId))
              .limit(1)
          )[0]?.name ?? null)
        : null;

      // Loads due through the window, or already overdue, not yet received.
      const delRows = await d
        .select({ dl: deliveries, seq: tasks.name, fab: companies.name })
        .from(deliveries)
        .leftJoin(tasks, eq(tasks.id, deliveries.sequenceTaskId))
        .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
        .where(
          and(eq(deliveries.projectId, pid), isNull(deliveries.receivedDate))
        )
        .limit(200);
      const upcomingDeliveries = delRows
        .filter(r => r.dl.needDate == null || r.dl.needDate <= to)
        .map(r => ({
          id: r.dl.id,
          loadNumber: r.dl.loadNumber,
          description: r.dl.description,
          needDate: r.dl.needDate,
          promisedDate: r.dl.promisedDate,
          status: r.dl.status,
          tons: r.dl.tons,
          pieces: r.dl.pieces,
          fabricatorName: r.fab,
          sequenceName: r.seq,
          risk: deliveryRisk(r.dl, today),
        }))
        .sort((a, b) =>
          (a.needDate ?? "9999").localeCompare(b.needDate ?? "9999")
        )
        .slice(0, 50);

      // Work that drives the window: finishing inside it, or already off-track.
      const workRows = await d
        .select({
          id: tasks.id,
          wbs: tasks.wbs,
          name: tasks.name,
          startDate: tasks.startDate,
          finishDate: tasks.finishDate,
          percentComplete: tasks.percentComplete,
          health: tasks.scheduleHealth,
          isCritical: tasks.isCritical,
          status: tasks.status,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.projectId, pid),
            eq(tasks.kind, "sequence"),
            eq(tasks.isSummary, false),
            ne(tasks.status, "complete")
          )
        )
        .limit(400);
      const work = workRows
        .filter(
          t =>
            ["delayed", "at_risk", "blocked"].includes(t.health) ||
            (t.finishDate != null &&
              t.finishDate >= today &&
              t.finishDate <= to) ||
            (t.startDate != null && t.startDate >= today && t.startDate <= to)
        )
        .sort((a, b) => {
          const rank = (t: (typeof workRows)[number]) =>
            t.health === "blocked"
              ? 0
              : t.isCritical && t.health !== "on_track"
                ? 1
                : t.isCritical
                  ? 2
                  : 3;
          return (
            rank(a) - rank(b) ||
            (a.finishDate ?? "9999").localeCompare(b.finishDate ?? "9999")
          );
        })
        .slice(0, 40);

      // Milestones inside the window.
      const milestones = await d
        .select({
          id: tasks.id,
          name: tasks.name,
          finishDate: tasks.finishDate,
          health: tasks.scheduleHealth,
          status: tasks.status,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.projectId, pid),
            eq(tasks.kind, "milestone"),
            gte(tasks.finishDate, today),
            lte(tasks.finishDate, to)
          )
        )
        .orderBy(tasks.finishDate)
        .limit(20);

      // Open RFIs that could stall the work (oldest first), if the viewer can see logs.
      let rfis: {
        id: number;
        label: string;
        title: string;
        ageDays: number;
        dueDate: string | null;
        assigneeName: string | null;
      }[] = [];
      if (effectivePrivileges(s, pid).has("log.view")) {
        const [rfiApp] = await d
          .select()
          .from(wfApps)
          .where(eq(wfApps.key, "rfi"))
          .limit(1);
        if (rfiApp) {
          const rows = await d
            .select({
              id: wfItems.id,
              number: wfItems.number,
              title: wfItems.title,
              dueDate: wfItems.dueDate,
              createdAt: wfItems.createdAt,
              assigneeId: wfItems.assigneeId,
            })
            .from(wfItems)
            .innerJoin(wfStates, eq(wfStates.id, wfItems.stateId))
            .where(
              and(
                eq(wfItems.appId, rfiApp.id),
                eq(wfItems.projectId, pid),
                ne(wfStates.category, "end")
              )
            )
            .limit(50);
          const names = new Map<number, string>();
          const ids = [
            ...new Set(
              rows.map(r => r.assigneeId).filter((x): x is number => x != null)
            ),
          ];
          if (ids.length)
            for (const u of await d
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(inArray(users.id, ids)))
              names.set(u.id, u.name ?? "");
          const now = Date.now();
          rfis = rows
            .map(r => ({
              id: r.id,
              label: itemLabel(rfiApp, r),
              title: r.title,
              ageDays: Math.floor(
                (now - new Date(r.createdAt).getTime()) / 86_400_000
              ),
              dueDate: r.dueDate,
              assigneeName: r.assigneeId
                ? (names.get(r.assigneeId) ?? null)
                : null,
            }))
            .sort((a, b) => b.ageDays - a.ageDays)
            .slice(0, 25);
        }
      }

      // Crew on site this week (Mon–Sun), for context.
      const wd = (new Date(parseDay(today) * 86_400_000).getUTCDay() + 6) % 7;
      const weekStart = addCalendarDays(today, -wd);
      const weekEnd = addCalendarDays(weekStart, 6);
      const [crew] = await d
        .select({
          hours: sql<number>`coalesce(sum(${timeEntries.hours}), 0)`,
          headcount: sql<number>`count(distinct ${timeEntries.userId})`,
        })
        .from(timeEntries)
        .where(
          and(
            eq(timeEntries.projectId, pid),
            gte(timeEntries.entryDate, weekStart),
            lte(timeEntries.entryDate, weekEnd)
          )
        );

      return {
        today,
        window: { from: today, to, days: input.days },
        project: {
          code: project.code,
          name: project.name,
          siteAddress: project.siteAddress,
          managerName: manager,
        },
        deliveries: upcomingDeliveries,
        work,
        milestones,
        rfis,
        crew: {
          hours: Math.round(Number(crew?.hours ?? 0) * 10) / 10,
          headcount: Number(crew?.headcount ?? 0),
          weekStart,
          weekEnd,
        },
      };
    }),
});
