import { and, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { projects } from "../../drizzle/schema";
import {
  AGENT_KEYS,
  AGENTS,
  DISMISS_REASON_KEYS,
  jobHealth,
  queues,
  snoozeChoices,
  type DismissReason,
  summaryLine,
  type AgentKey,
} from "../../shared/agents";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { can, visibleProjectIds } from "../security/access";
import { requireAdmin, sec } from "../security/guard";
import {
  assign,
  assignees,
  decide,
  reopen,
  snooze,
  visibleItems,
} from "../services/agents/actions";
import { lastRunAt, runAgents } from "../services/agents";
import { replayableJobs, replayJob } from "../services/agents/replay";
import { ruleStats } from "../services/agents/stats";
import { orgToday } from "../services/calendars";
import { zId } from "./_util";

const zAgent = z.enum(AGENT_KEYS as [AgentKey, ...AgentKey[]]);
const DAY_MS = 86_400_000;
const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const zReason = z.enum(
  DISMISS_REASON_KEYS as [DismissReason, ...DismissReason[]]
);

export const agentsRouter = router({
  /** The agents home: the opening line, a card per agent, job health and what needs a decision. */
  home: protectedProcedure.query(async ({ ctx }) => {
    const items = await visibleItems(ctx);
    const today = await orgToday();
    // Proposals someone else decides are still risks to this person: they see them, they cannot act on them.
    const { open, needsYou, risks, snoozed } = queues(items, today);
    const dayAgo = Date.now() - DAY_MS;
    const carriedOut = items.filter(
      i =>
        i.status === "done" &&
        i.decidedAt != null &&
        Date.parse(i.decidedAt) >= dayAgo
    );
    const ids = visibleProjectIds(await sec(ctx));
    const d = await db();
    const active = ids.length
      ? (
          await d
            .select({ id: projects.id })
            .from(projects)
            .where(and(inArray(projects.id, ids), eq(projects.state, "active")))
        ).map(p => p.id)
      : [];
    const activeSet = new Set(active);
    return {
      today,
      snoozeChoices: snoozeChoices(today),
      lastRunAt: await lastRunAt(),
      line: summaryLine({
        carriedOut: carriedOut.length,
        needsYou: needsYou.length,
        risks: risks.length,
      }),
      agents: AGENT_KEYS.map(key => ({
        key,
        name: AGENTS[key].name,
        blurb: AGENTS[key].blurb,
        live: AGENTS[key].live,
        waiting: needsYou.filter(i => i.agent === key).length,
        risks: risks.filter(i => i.agent === key).length,
        open: open.filter(i => i.agent === key).length,
      })),
      health: {
        active: active.length,
        ...jobHealth(
          active,
          open.filter(i => i.projectId != null && activeSet.has(i.projectId))
        ),
      },
      needsYou,
      risks,
      snoozed,
      recent: items
        .filter(i => i.decidedAt != null)
        .sort((a, b) => b.decidedAt!.localeCompare(a.decidedAt!))
        .slice(0, 20),
    };
  }),

  /** Everything one agent has open, plus what was decided in the last week. */
  list: protectedProcedure
    .input(z.object({ agent: zAgent }))
    .query(({ ctx, input }) => visibleItems(ctx, input.agent)),

  /** One job's open findings for its Risks tab: what needs this person, what is watched, what is snoozed. */
  forJob: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      if (!s.isAdmin && !can(s, "project.view", input.projectId))
        throw new TRPCError({ code: "NOT_FOUND", message: "Job not found" });
      const today = await orgToday();
      const items = (await visibleItems(ctx)).filter(
        i => i.projectId === input.projectId
      );
      const q = queues(items, today);
      const health = jobHealth([input.projectId], q.open);
      return {
        today,
        snoozeChoices: snoozeChoices(today),
        health: health.at_risk
          ? ("at_risk" as const)
          : health.watch
            ? ("watch" as const)
            : ("healthy" as const),
        needsYou: q.needsYou,
        risks: q.risks,
        snoozed: q.snoozed,
      };
    }),

  decide: protectedProcedure
    .input(
      z.object({
        id: zId,
        decision: z.enum(["approve", "dismiss"]),
        reason: zReason.optional(),
        note: z.string().trim().max(255).optional(),
      })
    )
    .mutation(({ ctx, input }) =>
      decide(ctx, input.id, input.decision, {
        reason: input.reason,
        note: input.note,
      })
    ),

  /** Hide a card until a day; `until: null` wakes it now. Past the need-by day needs `pastNeedBy`. */
  snooze: protectedProcedure
    .input(
      z.object({
        id: zId,
        until: zDay.nullable(),
        pastNeedBy: z.boolean().optional(),
      })
    )
    .mutation(({ ctx, input }) =>
      snooze(ctx, input.id, input.until, input.pastNeedBy ?? false)
    ),

  /** Who a card can be handed to: active people who can decide it. */
  assignees: protectedProcedure
    .input(z.object({ id: zId }))
    .query(({ ctx, input }) => assignees(ctx, input.id)),

  /** Hand a card to someone who can decide it; `userId: null` takes it back. */
  assign: protectedProcedure
    .input(z.object({ id: zId, userId: zId.nullable() }))
    .mutation(({ ctx, input }) => assign(ctx, input.id, input.userId)),

  /** Undo a dismissal, for a few minutes after it. */
  reopen: protectedProcedure
    .input(z.object({ id: zId }))
    .mutation(({ ctx, input }) => reopen(ctx, input.id)),

  /** How each rule has fared in the decision log: raised, approved, dismissed, ignored. Administrators only. */
  rules: protectedProcedure
    .input(z.object({ days: z.number().int().min(7).max(365) }).optional())
    .query(async ({ ctx, input }) => {
      requireAdmin(ctx);
      return ruleStats(await db(), input?.days ?? 90);
    }),

  /** Jobs the replay can run on. Administrators only. */
  replayJobs: protectedProcedure.query(async ({ ctx }) => {
    requireAdmin(ctx);
    return replayableJobs(await db());
  }),

  /** What the agents would have flagged on a job, day by day through its history. Read-only. Administrators only. */
  replay: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(async ({ ctx, input }) => {
      requireAdmin(ctx);
      try {
        return await replayJob(await db(), input.projectId, {
          today: await orgToday(),
        });
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "The replay failed.",
        });
      }
    }),

  /** Run every agent now instead of waiting for the next scheduled check. Administrators only. */
  runNow: protectedProcedure.mutation(async ({ ctx }) => {
    requireAdmin(ctx);
    return runAgents({ force: true });
  }),
});
