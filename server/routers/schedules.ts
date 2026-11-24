import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  reportSchedules,
  reportSnapshots,
  reports,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import { sec } from "../security/guard";
import {
  assertReportSourceAccess,
  type ReportResult,
} from "../services/reports";
import { nextRun } from "../services/reports/nextRun";
import { scheduleEditRevision } from "../services/reports/scheduleRevision";
import type { SourceKey } from "../../shared/reports";
import { loadReport, runParamsSchema } from "./reports";
import { zId } from "./_util";

const scheduleSchema = z
  .object({
    id: zId.optional(),
    reportId: zId,
    frequency: z.enum(["weekly", "monthly"]),
    dayOfWeek: z.number().int().min(1).max(7).optional(),
    dayOfMonth: z.number().int().min(1).max(28).optional(),
    hour: z.number().int().min(0).max(23),
    recipientIds: z.array(zId).min(1).max(100),
    params: runParamsSchema.optional(),
    isActive: z.boolean().default(true),
  })
  .refine(
    s =>
      s.frequency === "weekly" ? s.dayOfWeek != null : s.dayOfMonth != null,
    "Choose the scheduled day"
  );
type Ctx = Parameters<typeof sec>[0];
async function editable(ctx: Ctx, id: number) {
  const d = await db();
  const [schedule] = await d
    .select()
    .from(reportSchedules)
    .where(eq(reportSchedules.id, id))
    .limit(1);
  if (!schedule)
    throw new TRPCError({ code: "NOT_FOUND", message: "Schedule not found" });
  if (schedule.ownerId !== ctx.user.id && ctx.user.role !== "admin")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the schedule owner can change it",
    });
  await loadReport(ctx, schedule.reportId);
  return schedule;
}
export const schedulesRouter = router({
  list: protectedProcedure
    .input(z.object({ reportId: zId.optional() }).optional())
    .query(async ({ ctx, input }) => {
      const d = await db();
      const mine =
        ctx.user.role === "admin"
          ? undefined
          : eq(reportSchedules.ownerId, ctx.user.id);
      if (input?.reportId) await loadReport(ctx, input.reportId);
      return d
        .select({ schedule: reportSchedules, reportName: reports.name })
        .from(reportSchedules)
        .innerJoin(reports, eq(reports.id, reportSchedules.reportId))
        .where(
          and(
            mine,
            input?.reportId
              ? eq(reportSchedules.reportId, input.reportId)
              : undefined
          )
        )
        .orderBy(desc(reportSchedules.createdAt));
    }),
  save: protectedProcedure
    .input(scheduleSchema)
    .mutation(async ({ ctx, input }) => {
      const report = await loadReport(ctx, input.reportId);
      assertReportSourceAccess(
        await sec(ctx),
        report.config.source as SourceKey
      );
      const current = input.id ? await editable(ctx, input.id) : null;
      const d = await db();
      const recipientIds = [...new Set(input.recipientIds)];
      const active = await d
        .select({ id: users.id, accessType: users.accessType })
        .from(users)
        .where(and(inArray(users.id, recipientIds), eq(users.isActive, true)));
      if (
        active.length !== recipientIds.length ||
        active.some(u => u.accessType === "passive")
      )
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Recipients must be active users who can sign in",
        });
      const org = await getSetting<{ timezone?: string }>("org", {});
      const values = {
        reportId: input.reportId,
        frequency: input.frequency,
        dayOfWeek: input.frequency === "weekly" ? input.dayOfWeek! : null,
        dayOfMonth: input.frequency === "monthly" ? input.dayOfMonth! : null,
        hour: input.hour,
        recipientIds,
        params: input.params ?? null,
        isActive: input.isActive,
        nextRunAt: nextRun(
          input,
          new Date(),
          org.timezone || "America/Phoenix"
        ),
        lastError: null,
      };
      if (current) {
        await d
          .update(reportSchedules)
          .set({ ...values, updatedAt: scheduleEditRevision })
          .where(
            and(
              eq(reportSchedules.id, current.id),
              eq(reportSchedules.ownerId, current.ownerId)
            )
          );
        return { id: current.id };
      }
      const [{ id }] = await d
        .insert(reportSchedules)
        .values({ ...values, ownerId: ctx.user.id })
        .$returningId();
      return { id };
    }),
  toggle: protectedProcedure
    .input(z.object({ id: zId, isActive: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const current = await editable(ctx, input.id);
      const org = await getSetting<{ timezone?: string }>("org", {});
      const d = await db();
      await d
        .update(reportSchedules)
        .set({
          isActive: input.isActive,
          nextRunAt: nextRun(
            current,
            new Date(),
            org.timezone || "America/Phoenix"
          ),
          updatedAt: scheduleEditRevision,
        })
        .where(
          and(
            eq(reportSchedules.id, current.id),
            eq(reportSchedules.ownerId, current.ownerId)
          )
        );
      return { ok: true };
    }),
  remove: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(async ({ ctx, input }) => {
      const current = await editable(ctx, input.id);
      const d = await db();
      await d
        .delete(reportSchedules)
        .where(
          and(
            eq(reportSchedules.id, current.id),
            eq(reportSchedules.ownerId, current.ownerId)
          )
        );
      return { ok: true };
    }),
  history: protectedProcedure
    .input(z.object({ reportId: zId }))
    .query(async ({ ctx, input }) => {
      const d = await db();
      return d
        .select({
          id: reportSnapshots.id,
          reportName: reportSnapshots.reportName,
          createdAt: reportSnapshots.createdAt,
          rowCount: reportSnapshots.rowCount,
          userId: reportSnapshots.userId,
        })
        .from(reportSnapshots)
        .where(
          and(
            eq(reportSnapshots.reportId, input.reportId),
            ctx.user.role === "admin"
              ? undefined
              : eq(reportSnapshots.userId, ctx.user.id)
          )
        )
        .orderBy(desc(reportSnapshots.createdAt), desc(reportSnapshots.id))
        .limit(100);
    }),
  snapshot: protectedProcedure
    .input(z.object({ id: zId }))
    .query(async ({ ctx, input }) => {
      const d = await db();
      const [snapshot] = await d
        .select()
        .from(reportSnapshots)
        .where(eq(reportSnapshots.id, input.id))
        .limit(1);
      if (!snapshot)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Snapshot not found",
        });
      if (snapshot.userId !== ctx.user.id && ctx.user.role !== "admin")
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "This snapshot belongs to another recipient",
        });
      return { ...snapshot, result: snapshot.result as ReportResult };
    }),
});
