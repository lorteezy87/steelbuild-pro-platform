import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { calendarSubscriptions, projects } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { requireJobModule, visibleProjects } from "../security/guard";
import {
  calendarName,
  jobCalendarEntries,
  removeJobCalendar,
  runSubscription,
  type CalendarProvider,
} from "../services/calendar/sync";
import { providerLabel } from "../services/connect/providers";
import { explainConnect, requireProvider } from "./connect";
import { bad, zId } from "./_util";

/**
 * Keeping jobs on a person's own outside calendar. The same four procedures for each calendar
 * service, so Outlook and Google behave alike: the jobs and which are on, turn one on or off,
 * update one now, and what a job would send.
 */
export function calendarProcedures(provider: CalendarProvider) {
  const label = providerLabel(provider);
  const mine = (userId: number) =>
    and(
      eq(calendarSubscriptions.userId, userId),
      eq(calendarSubscriptions.provider, provider)
    );
  return {
    /** The jobs this person keeps on this calendar. */
    calendar: protectedProcedure.query(async ({ ctx }) => {
      const d = await db();
      const visible = await visibleProjects(ctx);
      const subscribed = await d
        .select()
        .from(calendarSubscriptions)
        .where(mine(ctx.user.id));
      const jobs = visible.length
        ? await d
            .select({
              id: projects.id,
              code: projects.code,
              name: projects.name,
              state: projects.state,
            })
            .from(projects)
            .where(inArray(projects.id, visible))
        : [];
      return {
        jobs: jobs
          .filter(
            j =>
              j.state === "active" || subscribed.some(s => s.projectId === j.id)
          )
          .sort((a, b) =>
            `${a.code ?? ""} ${a.name}`.localeCompare(
              `${b.code ?? ""} ${b.name}`
            )
          )
          .map(j => {
            const subscription = subscribed.find(s => s.projectId === j.id);
            return {
              id: j.id,
              code: j.code,
              name: j.name,
              on: !!subscription,
              lastSyncAt: subscription?.lastSyncAt ?? null,
              lastSyncError: subscription?.lastSyncError ?? null,
            };
          }),
      };
    }),

    /** Put a job on, or take it off, this person's calendar. Turning it on syncs at once. */
    calendarSet: protectedProcedure
      .input(z.object({ projectId: zId, on: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        await requireJobModule(ctx, input.projectId);
        requireProvider(provider);
        if (!input.on) {
          await removeJobCalendar(provider, ctx.user.id, input.projectId);
          return { on: false as const };
        }
        const d = await db();
        await d
          .insert(calendarSubscriptions)
          .values({ userId: ctx.user.id, provider, projectId: input.projectId })
          .onDuplicateKeyUpdate({ set: { projectId: input.projectId } });
        try {
          return {
            on: true as const,
            ...(await runSubscription(provider, ctx.user.id, input.projectId)),
          };
        } catch (error) {
          return explainConnect(error, label);
        }
      }),

    /** Sync one job's calendar now. */
    calendarSync: protectedProcedure
      .input(z.object({ projectId: zId }))
      .mutation(async ({ ctx, input }) => {
        await requireJobModule(ctx, input.projectId);
        const d = await db();
        const [subscription] = await d
          .select({ id: calendarSubscriptions.id })
          .from(calendarSubscriptions)
          .where(
            and(
              mine(ctx.user.id),
              eq(calendarSubscriptions.projectId, input.projectId)
            )
          )
          .limit(1);
        if (!subscription)
          bad(`This job is not on your ${calendarName(provider)}.`);
        try {
          return await runSubscription(provider, ctx.user.id, input.projectId);
        } catch (error) {
          return explainConnect(error, label);
        }
      }),

    /** What a job would put on a calendar, before turning it on. */
    calendarPreview: protectedProcedure
      .input(z.object({ projectId: zId }))
      .query(async ({ ctx, input }) => {
        await requireJobModule(ctx, input.projectId);
        const entries = (await jobCalendarEntries(input.projectId)) ?? [];
        return {
          deliveries: entries.filter(e => e.type === "delivery").length,
          milestones: entries.filter(e => e.type === "milestone").length,
        };
      }),
  };
}

/**
 * Google Calendar with the signed-in person's own account. The sign-in can only make and use
 * calendars of this app's own; it cannot see the person's main calendar or anything else in Google.
 */
export const googleRouter = router(calendarProcedures("google"));
