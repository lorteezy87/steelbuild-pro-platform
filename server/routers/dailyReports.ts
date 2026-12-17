import { TRPCError } from "@trpc/server";
import { reportLineCost } from "@shared/equipmentPricing";
import { resolveRate } from "../services/laborRates";
import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  isNotNull,
  lt,
  ne,
} from "drizzle-orm";
import { z } from "zod";
import {
  dailyReportCrew,
  dailyReportEquipment,
  dailyReportProgress,
  dailyReports,
  dailyReportPostings,
  productionEvents,
  equipment,
  jobRoles,
  projects,
  tasks,
  timeCodes,
  timeEntries,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import {
  reportPhotoInput,
  uploadReportPhoto,
} from "../services/dailyReportPhotos";
import {
  withOperationReceipt,
  assertReportRevision,
} from "../services/offlineOperations";
import { drainDailyPostingRecomputes } from "../services/dailyPostingRecovery";
import {
  assertReportTransition,
  assertProgressLeaves,
  lockSavedReportTasks,
  lockReport,
  postingReplay,
  reportTimeLock,
  type ReportTx,
} from "../services/dailyPosting";
import { effectivePrivileges } from "../security/access";
import {
  hasJobModuleAccess,
  hasPriv,
  requireJobModule,
  sec,
} from "../security/guard";
import { emit, logActivity, notify } from "../services/events";
import { siteWeather, SiteWeatherError } from "../services/siteWeather";
import {
  draftStats,
  linkDraft,
  scoreDraftOnSubmit,
} from "../services/assistant/draftOutcome";
import { bad, getProjectOr404, round2, zDay, zId, zText } from "./_util";
import { assertTimeUnlocked } from "./time";

const crewLine = z.object({
  userId: zId,
  jobRoleId: zId.nullable().optional(),
  taskId: zId.nullable().optional(),
  stHours: z.number().min(0).max(24),
  otHours: z.number().min(0).max(24),
});
const equipLine = z.object({
  equipmentId: zId,
  operatingHours: z.number().min(0).max(24),
  standbyHours: z.number().min(0).max(24),
});
const progressLine = z.object({
  // Model contribution rows are immutable and must use the production bridge.
  productionEventId: z.null().optional(),
  taskId: zId,
  tons: z.number().min(0).max(100000),
  pieces: z.number().int().min(0).max(100000),
  note: zText(500).nullable().optional(),
});

async function loadReport(id: number) {
  const d = await db();
  const [r] = await d
    .select()
    .from(dailyReports)
    .where(eq(dailyReports.id, id))
    .limit(1);
  if (!r) bad("Daily report not found");
  return r;
}

/** Person rate → crew-line craft → profile role (services/laborRates.ts). */
async function rateFor(userId: number, d: ReportTx, crewRoleId: number | null) {
  const [u] = await d.select().from(users).where(eq(users.id, userId)).limit(1);
  const role = async (id: number | null | undefined) =>
    id
      ? (await d.select().from(jobRoles).where(eq(jobRoles.id, id)).limit(1))[0]
      : null;
  return {
    ...resolveRate(u, await role(crewRoleId), await role(u?.jobRoleId)),
    name: u?.name ?? `User ${userId}`,
  };
}

/**
 * Every change to a report names the revision the person was looking at. A report edited, submitted,
 * approved, returned or reopened by someone else since then is refused instead of overwritten or decided
 * unseen: an approver never posts crew hours or tons they did not review.
 */
const seenRevision = z.number().int().min(1);
function assertSeen(actual: number, seen: number) {
  if (actual !== seen)
    throw new TRPCError({
      code: "CONFLICT",
      message: `This report changed after you opened it (now revision ${actual}). Reload it and check it again.`,
    });
}

export const dailyReportsRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      const d = await db();
      const rows = await d
        .select()
        .from(dailyReports)
        .where(eq(dailyReports.projectId, input.projectId))
        .orderBy(desc(dailyReports.reportDate));
      const ids = rows.map(r => r.id);
      const crew = ids.length
        ? await d
            .select()
            .from(dailyReportCrew)
            .where(inArray(dailyReportCrew.reportId, ids))
        : [];
      const prog = ids.length
        ? await d
            .select()
            .from(dailyReportProgress)
            .where(inArray(dailyReportProgress.reportId, ids))
        : [];
      return rows.map(r => ({
        ...r,
        crewCount: crew.filter(c => c.reportId === r.id).length,
        crewHours: round2(
          crew
            .filter(c => c.reportId === r.id)
            .reduce((s, c) => s + c.stHours + c.otHours, 0)
        ),
        tons: round2(
          prog.filter(p => p.reportId === r.id).reduce((s, p) => s + p.tons, 0)
        ),
        pieces: prog
          .filter(p => p.reportId === r.id)
          .reduce((s, p) => s + p.pieces, 0),
      }));
    }),

  /** Submitted reports awaiting approval on jobs where the user holds dailyreport.approve. */
  /** Current weather at the job's site address, to fill a new report (see siteWeather.ts). */
  siteWeather: protectedProcedure
    .input(z.object({ projectId: zId }))
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      const job = await getProjectOr404(input.projectId);
      try {
        return await siteWeather(job.siteAddress);
      } catch (error) {
        if (error instanceof SiteWeatherError) bad(error.message);
        bad("The weather service did not answer. Try again in a minute.");
      }
    }),
  pending: protectedProcedure.query(async ({ ctx }) => {
    const d = await db();
    const s = await sec(ctx);
    if (!hasJobModuleAccess(s)) return [];
    const pids: number[] = [];
    s.projectWorkspace.forEach((_w, pid) => {
      if (effectivePrivileges(s, pid).has("dailyreport.approve"))
        pids.push(pid);
    });
    if (!pids.length) return [];
    return d
      .select({
        id: dailyReports.id,
        projectId: dailyReports.projectId,
        reportDate: dailyReports.reportDate,
        foremanId: dailyReports.foremanId,
        foremanName: users.name,
        projectCode: projects.code,
        projectName: projects.name,
        workPerformed: dailyReports.workPerformed,
        submittedAt: dailyReports.updatedAt,
        revision: dailyReports.revision,
      })
      .from(dailyReports)
      .innerJoin(projects, eq(projects.id, dailyReports.projectId))
      .leftJoin(users, eq(users.id, dailyReports.foremanId))
      .where(
        and(
          eq(dailyReports.status, "submitted"),
          inArray(dailyReports.projectId, pids)
        )
      )
      .orderBy(desc(dailyReports.reportDate));
  }),
  /**
   * The last report on this job before a date, as a starting point for a new one: who was on the crew,
   * which equipment ran, and which sequences were worked. Yours first, else anyone's. No tons, pieces,
   * notes or cost carry over: those are entered fresh each day.
   */
  previous: protectedProcedure
    .input(z.object({ projectId: zId, before: zDay }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      const d = await db();
      const pick = async (mine: boolean) =>
        (
          await d
            .select({
              id: dailyReports.id,
              reportDate: dailyReports.reportDate,
              foremanId: dailyReports.foremanId,
            })
            .from(dailyReports)
            .where(
              and(
                eq(dailyReports.projectId, input.projectId),
                lt(dailyReports.reportDate, input.before),
                ...(mine ? [eq(dailyReports.foremanId, ctx.user.id)] : [])
              )
            )
            .orderBy(desc(dailyReports.reportDate), desc(dailyReports.id))
            .limit(1)
        )[0];
      const r = (await pick(true)) ?? (await pick(false));
      if (!r) return null;
      const [crew, equipment, progress] = await Promise.all([
        d
          .select({
            userId: dailyReportCrew.userId,
            jobRoleId: dailyReportCrew.jobRoleId,
            taskId: dailyReportCrew.taskId,
            stHours: dailyReportCrew.stHours,
            otHours: dailyReportCrew.otHours,
          })
          .from(dailyReportCrew)
          .where(eq(dailyReportCrew.reportId, r.id)),
        d
          .select({
            equipmentId: dailyReportEquipment.equipmentId,
            operatingHours: dailyReportEquipment.operatingHours,
            standbyHours: dailyReportEquipment.standbyHours,
          })
          .from(dailyReportEquipment)
          .where(eq(dailyReportEquipment.reportId, r.id)),
        d
          .select({
            taskId: dailyReportProgress.taskId,
            productionEventId: dailyReportProgress.productionEventId,
          })
          .from(dailyReportProgress)
          .where(eq(dailyReportProgress.reportId, r.id)),
      ]);
      return {
        reportId: r.id,
        reportDate: r.reportDate,
        crew: crew.filter(c => c.userId != null) as {
          userId: number;
          jobRoleId: number | null;
          taskId: number | null;
          stHours: number;
          otHours: number;
        }[],
        equipment,
        taskIds: [
          ...new Set(
            progress.filter(p => !p.productionEventId).map(p => p.taskId)
          ),
        ],
      };
    }),

  get: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const r = await loadReport(input.id);
      await requireJobModule(ctx, r.projectId, "project.view");
      const d = await db();
      const [crew, equip, progress] = await Promise.all([
        d
          .select()
          .from(dailyReportCrew)
          .where(eq(dailyReportCrew.reportId, r.id)),
        d
          .select()
          .from(dailyReportEquipment)
          .where(eq(dailyReportEquipment.reportId, r.id)),
        d
          .select()
          .from(dailyReportProgress)
          .where(eq(dailyReportProgress.reportId, r.id)),
      ]);
      const fin = await hasPriv(ctx, "project.financials", r.projectId);
      return {
        report: r,
        crew,
        equipment: equip.map(e => ({ ...e, cost: fin ? e.cost : null })),
        progress,
        canApprove: await hasPriv(ctx, "dailyreport.approve", r.projectId),
        canEdit:
          (await hasPriv(ctx, "dailyreport.create", r.projectId)) &&
          (r.status === "draft" || r.status === "rejected"),
      };
    }),

  save: protectedProcedure
    .input(
      z.object({
        id: zId.optional(),
        operationId: z.string().uuid().optional(),
        expectedRevision: z.number().int().min(1).optional(),
        projectId: zId,
        reportDate: zDay,
        foremanId: zId.nullable().optional(),
        weather: zText(128).nullable().optional(),
        temperature: zText(32).nullable().optional(),
        workPerformed: z.string().max(20000).nullable().optional(),
        safetyNotes: z.string().max(20000).nullable().optional(),
        delayNotes: z.string().max(20000).nullable().optional(),
        crew: z.array(crewLine).max(200),
        equipment: z.array(equipLine).max(50),
        progress: z.array(progressLine).max(100),
        /** The AI draft this report was filled from, if any (see draftOutcome). */
        aiDraftId: zId.optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      const d = await db();
      const {
        id,
        operationId,
        expectedRevision,
        aiDraftId,
        crew,
        equipment: eqLines,
        progress,
        ...head
      } = input;
      // Every update names the revision it was based on, online or offline: no blind overwrite.
      if (id && expectedRevision === undefined)
        bad(
          "Reload the report before saving: the revision it was based on is missing"
        );
      const result = await d.transaction(async d =>
        withOperationReceipt(
          d,
          {
            userId: ctx.user.id,
            operationId,
            kind: "dailyReport.save",
            payload: input,
          },
          async () => {
            let revision = 1;
            let reportId = id;
            if (id) {
              const r = await lockReport(d, id, input.projectId);
              if (r.projectId !== input.projectId)
                bad("Report belongs to another job");
              if (operationId)
                assertReportRevision(r.revision, expectedRevision);
              else assertSeen(r.revision, expectedRevision!);
              assertReportTransition(r.status, "save");
              revision = r.revision + 1;
              const linked = await d
                .select({ id: dailyReportProgress.id })
                .from(dailyReportProgress)
                .where(
                  and(
                    eq(dailyReportProgress.reportId, id),
                    isNotNull(dailyReportProgress.productionEventId)
                  )
                )
                .limit(1);
              if (linked.length && r.reportDate !== input.reportDate)
                bad(
                  "Void linked model contributions before changing the report date"
                );
              await lockSavedReportTasks(
                d,
                input.projectId,
                crew.map(c => c.taskId),
                progress.map(p => p.taskId)
              );
              await d
                .update(dailyReports)
                .set({ ...head, revision, status: "draft", rejectReason: null })
                .where(eq(dailyReports.id, id));
              await d
                .delete(dailyReportCrew)
                .where(eq(dailyReportCrew.reportId, id));
              await d
                .delete(dailyReportEquipment)
                .where(eq(dailyReportEquipment.reportId, id));
              await d
                .delete(dailyReportProgress)
                .where(
                  and(
                    eq(dailyReportProgress.reportId, id),
                    isNull(dailyReportProgress.productionEventId)
                  )
                );
            } else {
              [{ id: reportId }] = await d
                .insert(dailyReports)
                .values({
                  ...head,
                  foremanId: head.foremanId ?? ctx.user.id,
                  createdBy: ctx.user.id,
                })
                .$returningId();
              await lockSavedReportTasks(
                d,
                input.projectId,
                crew.map(c => c.taskId),
                progress.map(p => p.taskId)
              );
            }
            const rid = reportId!;
            if (crew.length)
              await d.insert(dailyReportCrew).values(
                crew.map(c => ({
                  ...c,
                  reportId: rid,
                  jobRoleId: c.jobRoleId ?? null,
                  taskId: c.taskId ?? null,
                }))
              );
            if (eqLines.length) {
              const eqRows = await d
                .select()
                .from(equipment)
                .where(
                  inArray(
                    equipment.id,
                    eqLines.map(e => e.equipmentId)
                  )
                );
              await d.insert(dailyReportEquipment).values(
                eqLines.map(e => {
                  const row = eqRows.find(x => x.id === e.equipmentId);
                  // Usage bases price here; rental bases are charged from on-rent bookings instead.
                  const cost = row
                    ? reportLineCost(row, e.operatingHours, e.standbyHours)
                    : 0;
                  return { ...e, reportId: rid, cost: round2(cost) };
                })
              );
            }
            if (progress.length) {
              await d.insert(dailyReportProgress).values(
                progress.map(p => ({
                  ...p,
                  note: p.note ?? null,
                  reportId: rid,
                  projectId: input.projectId,
                  reportDate: input.reportDate,
                }))
              );
            }
            return { id: rid, revision };
          }
        )
      );
      const { id: rid } = result.response;
      // Measurement only: a failure here must never cost the save.
      if (aiDraftId)
        await linkDraft(aiDraftId, rid, input.projectId, ctx.user.id).catch(
          () => undefined
        );
      if (result.replayed) return result.response;
      if (!id)
        await logActivity(ctx, {
          projectId: input.projectId,
          entityType: "dailyReport",
          entityId: rid,
          action: "create",
          summary: `started daily report for ${input.reportDate}`,
        });
      await emit(ctx, "dailyReport", id ? "update" : "add", {
        id: rid,
        projectId: input.projectId,
        reportDate: input.reportDate,
      });
      return result.response;
    }),

  uploadPhoto: protectedProcedure
    .input(reportPhotoInput)
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      await requireJobModule(ctx, input.projectId, "document.upload");
      return uploadReportPhoto(ctx.user.id, input);
    }),

  /** How the job's AI drafts did: how many went in with the hours and tons as drafted. For approvers. */
  aiDraftStats: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.approve");
      return draftStats(input.projectId);
    }),

  submit: protectedProcedure
    .input(z.object({ id: zId, expectedRevision: seenRevision }))
    .mutation(async ({ ctx, input }) => {
      const initial = await loadReport(input.id);
      await requireJobModule(ctx, initial.projectId, "dailyreport.create");
      const r = await (
        await db()
      ).transaction(async d => {
        const r = await lockReport(d, input.id, initial.projectId);
        assertSeen(r.revision, input.expectedRevision);
        assertReportTransition(r.status, "submit");
        await d
          .update(dailyReports)
          .set({ status: "submitted", revision: r.revision + 1 })
          .where(eq(dailyReports.id, r.id));
        return r;
      });
      await scoreDraftOnSubmit(r.id).catch(() => undefined);
      const p = await getProjectOr404(r.projectId);
      await notify(
        ctx,
        [p.managerId],
        {
          title: `Daily report submitted: ${p.name} ${r.reportDate}`,
          link: `/jobs/${p.id}/daily/${r.id}`,
        },
        "approval"
      );
      await logActivity(ctx, {
        projectId: r.projectId,
        entityType: "dailyReport",
        entityId: r.id,
        action: "submit",
        summary: `submitted daily report ${r.reportDate}`,
      });
      await emit(ctx, "dailyReport", "update", {
        id: r.id,
        projectId: r.projectId,
        status: "submitted",
      });
      return { ok: true };
    }),

  /** Approval posts crew hours as time entries, equipment cost, and erected tons/pieces to sequences. */
  approve: protectedProcedure
    .input(
      z.object({
        id: zId,
        requestId: z.string().uuid().optional(),
        expectedRevision: seenRevision,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const initial = await loadReport(input.id);
      await requireJobModule(ctx, initial.projectId, "dailyreport.approve");
      const outcome = await (
        await db()
      ).transaction(async tx => {
        const r = await lockReport(tx, input.id, initial.projectId);
        if (await postingReplay(tx, r.id, "approve", input.requestId))
          return null;
        assertSeen(r.revision, input.expectedRevision);
        assertReportTransition(r.status, "approve");
        assertTimeUnlocked(r.reportDate, await reportTimeLock(tx));
        const d = tx;
        const crew = await d
          .select()
          .from(dailyReportCrew)
          .where(eq(dailyReportCrew.reportId, r.id));
        const progress = await d
          .select()
          .from(dailyReportProgress)
          .where(eq(dailyReportProgress.reportId, r.id));
        const codes = await d.select().from(timeCodes);
        const regular =
          codes.find(c => c.name.toLowerCase() === "regular") ?? codes[0];
        const overtime =
          codes.find(c => c.name.toLowerCase().startsWith("overtime")) ??
          regular;
        const now = new Date();
        // Keyed per crew line: the same person can work two crafts on one report.
        const crewRates = new Map<
          number,
          Awaited<ReturnType<typeof rateFor>>
        >();
        for (const c of crew) {
          if (c.userId)
            crewRates.set(
              c.id,
              await rateFor(c.userId, tx, c.jobRoleId ?? null)
            );
        }
        const unpriced = crew.filter(
          c =>
            c.userId &&
            c.stHours + c.otHours > 0 &&
            crewRates.get(c.id)!.costSource === "none"
        );
        if (unpriced.length)
          bad(
            `No cost rate for ${[...new Set(unpriced.map(c => crewRates.get(c.id)!.name))].join(", ")}. ` +
              "Set a cost rate on their profile, give them a role, or pick a craft on their crew line, then approve. " +
              "Approving now would post their hours at $0."
          );
        const entryIds: number[] = [];

        const bookingCrew = crew.filter(
          c => c.userId && (c.stHours > 0 || c.otHours > 0)
        );
        // Include progress tasks now: never acquire more task locks after time-entry writes.
        const taskIds = [
          ...new Set(
            [
              ...bookingCrew.map(c => c.taskId),
              ...progress.map(p => p.taskId),
            ].filter((id): id is number => id != null)
          ),
        ];
        const lockedTasks = taskIds.length
          ? await tx
              .select()
              .from(tasks)
              .where(inArray(tasks.id, taskIds))
              .orderBy(asc(tasks.id))
              .for("update")
          : [];
        for (const c of bookingCrew) {
          if (!c.taskId) continue;
          const task = lockedTasks.find(t => t.id === c.taskId);
          if (!task) bad("This task was deleted — pick another task");
          if (task.projectId !== r.projectId)
            bad("Task does not belong to the selected job");
        }
        for (const p of progress) {
          const task = lockedTasks.find(t => t.id === p.taskId);
          if (!task || task.projectId !== r.projectId)
            bad("Progress task is missing or belongs to another job");
          if (p.productionEventId && task.kind !== "sequence")
            bad("Linked production must reference a sequence");
        }
        await assertProgressLeaves(
          tx,
          progress.map(p => p.taskId)
        );
        for (const c of crew) {
          if (!c.userId) continue;
          const rate = crewRates.get(c.id)!;
          const lines: { hours: number; code: typeof regular }[] = [];
          if (c.stHours > 0) lines.push({ hours: c.stHours, code: regular });
          if (c.otHours > 0) lines.push({ hours: c.otHours, code: overtime });
          for (const l of lines) {
            const mult = l.code?.multiplier ?? 1;
            const [{ id: entryId }] = await tx
              .insert(timeEntries)
              .values({
                userId: c.userId,
                projectId: r.projectId,
                taskId: c.taskId ?? null,
                timeCodeId: l.code?.id ?? null,
                entryDate: r.reportDate,
                hours: l.hours,
                notes: `Daily report ${r.reportDate}`,
                state: "approved",
                source: "daily_report",
                sourceId: r.id,
                costAmount: round2(l.hours * rate.cost * mult),
                billAmount:
                  l.code?.billable === false
                    ? 0
                    : round2(l.hours * rate.bill * mult),
                approvedBy: ctx.user.id,
                approvedAt: now,
              })
              .$returningId();
            entryIds.push(entryId);
          }
        }
        for (const p of progress) {
          const t = lockedTasks.find(t => t.id === p.taskId);
          if (!t || t.projectId !== r.projectId)
            bad("Progress task is missing or belongs to another job");
          const set = {
            erectedTons: Math.round((t.erectedTons + p.tons) * 1e9) / 1e9,
            erectedPieces: t.erectedPieces + p.pieces,
            actualStart: t.actualStart ?? r.reportDate,
            status: t.status === "not_started" ? "in_progress" : t.status,
          };
          await tx.update(tasks).set(set).where(eq(tasks.id, t.id));
          Object.assign(t, set); // Preserve accumulation for repeated progress lines.
          await tx
            .update(dailyReportProgress)
            .set({ posted: true })
            .where(eq(dailyReportProgress.id, p.id));
        }
        // Sequences that reach planned tonnage are complete.
        if (progress.length) {
          const ts = lockedTasks.filter(t =>
            progress.some(p => p.taskId === t.id)
          );
          for (const t of ts) {
            if (
              t.kind === "sequence" &&
              t.plannedTons > 0 &&
              t.erectedTons >= t.plannedTons - 1e-6 &&
              t.status !== "done"
            ) {
              await tx
                .update(tasks)
                .set({
                  status: "done",
                  percentComplete: 100,
                  actualFinish: r.reportDate,
                })
                .where(eq(tasks.id, t.id));
            }
          }
        }
        await tx
          .update(dailyReports)
          .set({
            status: "approved",
            approvedBy: ctx.user.id,
            approvedAt: now,
            revision: r.revision + 1,
          })
          .where(eq(dailyReports.id, r.id));
        await tx
          .update(productionEvents)
          .set({ status: "approved" })
          .where(
            and(
              eq(productionEvents.reportId, r.id),
              ne(productionEvents.status, "void")
            )
          );
        const postedTime = await tx
          .select()
          .from(timeEntries)
          .where(
            and(
              eq(timeEntries.source, "daily_report"),
              eq(timeEntries.sourceId, r.id)
            )
          );
        const equipmentSnapshot = await tx
          .select()
          .from(dailyReportEquipment)
          .where(eq(dailyReportEquipment.reportId, r.id));
        await tx.insert(dailyReportPostings).values({
          reportId: r.id,
          action: "approve",
          requestId: input.requestId ?? null,
          actorId: ctx.user.id,
          snapshot: {
            report: r,
            crew,
            progress,
            equipment: equipmentSnapshot,
            timeEntries: postedTime,
          },
        });
        return { r, crew, progress, entryIds };
      });
      await drainDailyPostingRecomputes();
      if (!outcome) return { ok: true };
      const { r, crew, progress, entryIds } = outcome;
      for (const entryId of entryIds) {
        await emit(ctx, "timeEntry", "add", {
          id: entryId,
          projectId: r.projectId,
          entryDate: r.reportDate,
          source: "daily_report",
          sourceId: r.id,
          state: "approved",
        });
      }
      await notify(
        ctx,
        [r.createdBy, r.foremanId],
        {
          title: `Daily report approved: ${r.reportDate}`,
          link: `/jobs/${r.projectId}/daily/${r.id}`,
        },
        "approval"
      );
      await logActivity(ctx, {
        projectId: r.projectId,
        entityType: "dailyReport",
        entityId: r.id,
        action: "approve",
        summary: `approved daily report ${r.reportDate} (${crew.length} crew, ${round2(progress.reduce((s, p) => s + p.tons, 0))} tons)`,
      });
      await emit(ctx, "dailyReport", "update", {
        id: r.id,
        projectId: r.projectId,
        status: "approved",
      });
      return { ok: true };
    }),

  reject: protectedProcedure
    .input(
      z.object({
        id: zId,
        reason: zText(1000).min(1),
        expectedRevision: seenRevision,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const initial = await loadReport(input.id);
      await requireJobModule(ctx, initial.projectId, "dailyreport.approve");
      const r = await (
        await db()
      ).transaction(async d => {
        const r = await lockReport(d, input.id, initial.projectId);
        assertSeen(r.revision, input.expectedRevision);
        assertReportTransition(r.status, "reject");
        await d
          .update(dailyReports)
          .set({
            status: "rejected",
            rejectReason: input.reason,
            revision: r.revision + 1,
          })
          .where(eq(dailyReports.id, r.id));
        return r;
      });
      await notify(
        ctx,
        [r.createdBy, r.foremanId],
        {
          title: `Daily report returned: ${r.reportDate}`,
          body: input.reason,
          link: `/jobs/${r.projectId}/daily/${r.id}`,
        },
        "approval"
      );
      await emit(ctx, "dailyReport", "update", {
        id: r.id,
        projectId: r.projectId,
        status: "rejected",
        rejectReason: input.reason,
      });
      return { ok: true };
    }),

  /** Reverse an approval (removes posted time and progress) so the report can be corrected. */
  reopen: protectedProcedure
    .input(
      z.object({
        id: zId,
        requestId: z.string().uuid().optional(),
        expectedRevision: seenRevision,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const initial = await loadReport(input.id);
      await requireJobModule(ctx, initial.projectId, "dailyreport.approve");
      const outcome = await (
        await db()
      ).transaction(async d => {
        const r = await lockReport(d, input.id, initial.projectId);
        if (await postingReplay(d, r.id, "reopen", input.requestId))
          return null;
        assertSeen(r.revision, input.expectedRevision);
        assertReportTransition(r.status, "reopen");
        assertTimeUnlocked(r.reportDate, await reportTimeLock(d));
        const progress = await d
          .select()
          .from(dailyReportProgress)
          .where(eq(dailyReportProgress.reportId, r.id));
        const taskIds = [...new Set(progress.map(p => p.taskId))];
        const lockedTasks = taskIds.length
          ? await d
              .select()
              .from(tasks)
              .where(inArray(tasks.id, taskIds))
              .orderBy(asc(tasks.id))
              .for("update")
          : [];
        const postedTime = await d
          .select()
          .from(timeEntries)
          .where(
            and(
              eq(timeEntries.source, "daily_report"),
              eq(timeEntries.sourceId, r.id)
            )
          )
          .orderBy(asc(timeEntries.id))
          .for("update");
        if (postedTime.some(e => e.state === "invoiced"))
          bad("Hours from this report are already invoiced");
        const timeLockedThrough = await reportTimeLock(d);
        for (const e of postedTime)
          assertTimeUnlocked(e.entryDate, timeLockedThrough);
        await d
          .delete(timeEntries)
          .where(
            and(
              eq(timeEntries.source, "daily_report"),
              eq(timeEntries.sourceId, r.id)
            )
          );
        for (const p of progress.filter(x => x.posted)) {
          const t = lockedTasks.find(t => t.id === p.taskId);
          if (!t || t.projectId !== r.projectId)
            bad("Posted task is missing or belongs to another job");
          const tons = Math.max(
            0,
            Math.round((t.erectedTons - p.tons) * 1e9) / 1e9
          );
          const taskUpdate = {
            erectedTons: tons,
            erectedPieces: Math.max(0, t.erectedPieces - p.pieces),
            status:
              t.status === "done" && tons < t.plannedTons
                ? "in_progress"
                : t.status,
            actualFinish:
              t.status === "done" && tons < t.plannedTons
                ? null
                : t.actualFinish,
          };
          await d.update(tasks).set(taskUpdate).where(eq(tasks.id, t.id));
          Object.assign(t, taskUpdate);
          await d
            .update(dailyReportProgress)
            .set({ posted: false })
            .where(eq(dailyReportProgress.id, p.id));
        }
        await d
          .update(dailyReports)
          .set({
            status: "draft",
            approvedBy: null,
            approvedAt: null,
            revision: r.revision + 1,
          })
          .where(eq(dailyReports.id, r.id));
        await d
          .update(productionEvents)
          .set({ status: "draft" })
          .where(
            and(
              eq(productionEvents.reportId, r.id),
              ne(productionEvents.status, "void")
            )
          );
        const [posting] = await d
          .select()
          .from(dailyReportPostings)
          .where(
            and(
              eq(dailyReportPostings.reportId, r.id),
              eq(dailyReportPostings.action, "approve")
            )
          )
          .orderBy(desc(dailyReportPostings.id))
          .limit(1);
        await d.insert(dailyReportPostings).values({
          reportId: r.id,
          action: "reopen",
          requestId: input.requestId ?? null,
          actorId: ctx.user.id,
          reversesId: posting?.id ?? null,
          snapshot: { report: r, progress, timeEntries: postedTime },
        });
        return { r, postedTime };
      });
      await drainDailyPostingRecomputes();
      if (!outcome) return { ok: true };
      const { r, postedTime } = outcome;
      for (const e of postedTime)
        await emit(ctx, "timeEntry", "delete", {
          id: e.id,
          projectId: e.projectId,
          sourceId: r.id,
        });
      await logActivity(ctx, {
        projectId: r.projectId,
        entityType: "dailyReport",
        entityId: r.id,
        action: "reopen",
        summary: `reopened daily report ${r.reportDate}`,
      });
      await emit(ctx, "dailyReport", "update", {
        id: r.id,
        projectId: r.projectId,
        status: "draft",
      });
      return { ok: true };
    }),

  remove: protectedProcedure
    .input(z.object({ id: zId, expectedRevision: seenRevision }))
    .mutation(async ({ ctx, input }) => {
      const initial = await loadReport(input.id);
      await requireJobModule(ctx, initial.projectId, "dailyreport.create");
      const r = await (
        await db()
      ).transaction(async d => {
        const r = await lockReport(d, input.id, initial.projectId);
        assertSeen(r.revision, input.expectedRevision);
        assertReportTransition(r.status, "remove");
        const [linked] = await d
          .select({ id: productionEvents.id })
          .from(productionEvents)
          .where(
            and(
              eq(productionEvents.reportId, r.id),
              ne(productionEvents.status, "void")
            )
          )
          .limit(1);
        if (linked)
          bad("Void linked model contributions before deleting this report");
        await d
          .delete(dailyReportCrew)
          .where(eq(dailyReportCrew.reportId, r.id));
        await d
          .delete(dailyReportEquipment)
          .where(eq(dailyReportEquipment.reportId, r.id));
        await d
          .delete(dailyReportProgress)
          .where(eq(dailyReportProgress.reportId, r.id));
        await d.delete(dailyReports).where(eq(dailyReports.id, r.id));
        return r;
      });
      await emit(ctx, "dailyReport", "delete", {
        id: r.id,
        projectId: r.projectId,
      });
      return { ok: true };
    }),

  /** Field shortcut: add a crew member as a Passive (no-login) resource. */
  addCrewMember: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        name: zText(200).min(1),
        jobRoleId: zId.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      const d = await db();
      const [{ id }] = await d
        .insert(users)
        .values({
          openId: `local:${randomUUID()}`,
          name: input.name,
          accessType: "passive",
          jobRoleId: input.jobRoleId ?? null,
        })
        .$returningId();
      return { id };
    }),
});
