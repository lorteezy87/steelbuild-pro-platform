import { and, desc, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { dailyReports, productionEvents, tasks } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule } from "../security/guard";
import { captureProduction, voidProduction } from "../services/production";
import { zDay, zId } from "./_util";
export const productionRouter = router({
  context: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      const d = await db();
      const events = await d
        .select()
        .from(productionEvents)
        .where(eq(productionEvents.projectId, input.projectId))
        .orderBy(desc(productionEvents.id))
        .limit(101);
      const [{ total }] = await d
        .select({ total: sql<number>`count(*)` })
        .from(productionEvents)
        .where(eq(productionEvents.projectId, input.projectId));
      return {
        eventTotal: Number(total),
        nextCursor: events.length > 100 ? events[99].id : null,
        reports: await d
          .select({
            id: dailyReports.id,
            reportDate: dailyReports.reportDate,
            status: dailyReports.status,
            revision: dailyReports.revision,
          })
          .from(dailyReports)
          .where(eq(dailyReports.projectId, input.projectId))
          .orderBy(desc(dailyReports.reportDate)),
        sequences: await d
          .select({ id: tasks.id, name: tasks.name })
          .from(tasks)
          .where(
            and(
              eq(tasks.projectId, input.projectId),
              eq(tasks.kind, "sequence")
            )
          ),
        events: events.slice(0, 100),
      };
    }),
  history: protectedProcedure
    .input(z.object({ projectId: zId, beforeId: zId }))
    .query(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "project.view");
      const events = await (
        await db()
      )
        .select()
        .from(productionEvents)
        .where(
          and(
            eq(productionEvents.projectId, input.projectId),
            lt(productionEvents.id, input.beforeId)
          )
        )
        .orderBy(desc(productionEvents.id))
        .limit(101);
      return {
        events: events.slice(0, 100),
        nextCursor: events.length > 100 ? events[99].id : null,
      };
    }),
  capture: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        reportId: zId,
        taskId: zId,
        workDate: zDay,
        expectedRevision: z.number().int().min(1),
        requestId: z.string().uuid(),
        pieces: z
          .array(
            z.object({
              key: z.string().min(1).max(240),
              fingerprint: z.string().min(1).max(100),
            })
          )
          .min(1)
          .max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      await requireJobModule(ctx, input.projectId, "project.view");
      return (await db()).transaction(tx =>
        captureProduction(tx, input, ctx.user.id)
      );
    }),
  void: protectedProcedure
    .input(
      z.object({
        projectId: zId,
        reportId: zId,
        eventId: zId,
        expectedRevision: z.number().int().min(1),
        reason: z.string().trim().min(5).max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await requireJobModule(ctx, input.projectId, "dailyreport.create");
      return (await db()).transaction(tx =>
        voidProduction(tx, input, ctx.user.id)
      );
    }),
});
