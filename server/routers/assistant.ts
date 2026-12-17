import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { orgToday } from "../services/calendars";
import {
  assertBudget,
  mayUseAssistant,
  monthSpend,
} from "../services/assistant/chat";
import { getChat, startChat } from "../services/assistant/chatJobs";
import { AssistantError } from "../services/assistant/claude";
import {
  assistantConfig,
  withCompanyBudget,
} from "../services/assistant/config";
import {
  deleteReview,
  draftRfis,
  getReview,
  listReviews,
  runDrawingReview,
  setFindingStatus,
} from "../services/assistant/drawingReview";
import { MAX_REVIEW_SHEETS, REVIEW_STAGES } from "@shared/drawingReview";
import {
  forget,
  forgetAllMine,
  listVisible,
  remember,
  resolveWatch,
} from "../services/assistant/memory";

const zId = z.number().int().positive();
/** The company's plan on a multi-company server; ASSISTANT_USER_IDS on a single-company one. */
const assistantProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!mayUseAssistant(assistantConfig(), ctx.user.id))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "The assistant is not turned on for your account.",
    });
  return next();
});
const asTrpc = (e: unknown): never => {
  if (e instanceof AssistantError)
    throw new TRPCError({
      code:
        e.code === "forbidden"
          ? "FORBIDDEN"
          : e.code === "budget"
            ? "TOO_MANY_REQUESTS"
            : e.code === "not_configured"
              ? "PRECONDITION_FAILED"
              : "BAD_GATEWAY",
      message: e.message,
    });
  throw e;
};

export const assistantRouter = router({
  /** Whether to show the assistant at all, whether it has a key, and this month's estimated spend. */
  status: protectedProcedure.query(async ({ ctx }) => {
    const c = withCompanyBudget(assistantConfig());
    const enabled = mayUseAssistant(c, ctx.user.id);
    if (!enabled) return { enabled: false as const };
    const month = (await orgToday()).slice(0, 7);
    return {
      enabled: true as const,
      configured: !!c.apiKey,
      model: c.model,
      webSearch: c.webSearch,
      month,
      usedUsd: await monthSpend(month),
      budgetUsd: c.monthlyBudgetUsd,
    };
  }),

  /**
   * One chat turn, run in the background: answers at once with an id, and the panel polls chatGet. A turn
   * with several lookups can outlast the ~60 s a proxy holds a silent request.
   */
  chatStart: assistantProcedure
    .input(
      z.object({
        projectId: zId.nullable(),
        messages: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().min(1).max(8000),
            })
          )
          .min(1)
          .max(40),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.messages[input.messages.length - 1].role !== "user")
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The last message must be yours.",
        });
      // Refuse at once, not after a poll, when the month's stop is reached.
      await assertBudget(withCompanyBudget(assistantConfig())).catch(asTrpc);
      return startChat(ctx, input);
    }),
  chatGet: assistantProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(({ ctx, input }) => getChat(ctx, input.id)),

  /** Drawing review (F16): read sheets, flag conflicts, draft RFIs into the log in Draft for the PM to review. */
  review: router({
    start: assistantProcedure
      .input(
        z.object({
          projectId: zId,
          sheetIds: z.array(zId).min(1).max(MAX_REVIEW_SHEETS),
          stage: z
            .enum(Object.keys(REVIEW_STAGES) as [keyof typeof REVIEW_STAGES])
            .default("unknown"),
          focus: z.string().max(1000).nullable().optional(),
          visual: z.boolean().default(true),
        })
      )
      .mutation(({ ctx, input }) =>
        // Answers at once with the review marked running; the screen watches it finish.
        runDrawingReview(ctx, input, { wait: false }).catch(asTrpc)
      ),
    list: assistantProcedure
      .input(z.object({ projectId: zId }))
      .query(({ ctx, input }) => listReviews(ctx, input.projectId)),
    get: assistantProcedure
      .input(z.object({ id: zId }))
      .query(({ ctx, input }) => getReview(ctx, input.id)),
    setFinding: assistantProcedure
      .input(
        z.object({
          reviewId: zId,
          findingId: zId,
          status: z.enum(["open", "dismissed"]),
        })
      )
      .mutation(({ ctx, input }) => setFindingStatus(ctx, input)),
    draftRfis: assistantProcedure
      .input(
        z.object({
          reviewId: zId,
          findingIds: z.array(zId).min(1).max(40),
        })
      )
      .mutation(({ ctx, input }) => draftRfis(ctx, input)),
    remove: assistantProcedure
      .input(z.object({ id: zId }))
      .mutation(({ ctx, input }) => deleteReview(ctx, input.id)),
  }),

  memory: router({
    list: assistantProcedure
      .input(
        z.object({ includeHistory: z.boolean().default(false) }).optional()
      )
      .query(({ ctx, input }) =>
        listVisible(ctx, { includeHistory: input?.includeHistory })
      ),
    /** Open watch items on one job, oldest first, for the job header. */
    watchForJob: assistantProcedure
      .input(z.object({ projectId: zId }))
      .query(async ({ ctx, input }) => {
        const today = await orgToday();
        return (await listVisible(ctx))
          .filter(
            m =>
              m.kind === "watch" &&
              m.status === "active" &&
              m.projectId === input.projectId
          )
          .sort((a, b) => a.id - b.id)
          .map(m => ({
            id: m.id,
            body: m.body,
            dueDate: m.dueDate,
            overdue: !!m.dueDate && m.dueDate <= today,
          }));
      }),
    /** Correct a note: writes a new one and keeps the old as history. */
    correct: assistantProcedure
      .input(z.object({ id: zId, body: z.string().min(4).max(600) }))
      .mutation(async ({ ctx, input }) => {
        const row = (await listVisible(ctx)).find(m => m.id === input.id);
        if (!row || !row.canChange)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Note not found, or not yours to change.",
          });
        const r = await remember(ctx, {
          kind: row.kind as never,
          scope: row.scope as never,
          body: input.body,
          projectId: row.projectId,
          dueDate: row.dueDate,
          supersedesId: row.id,
          source: "stated",
        });
        if (!r.ok)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Not saved: ${r.reason}.`,
          });
        return r;
      }),
    resolve: assistantProcedure
      .input(z.object({ id: zId }))
      .mutation(async ({ ctx, input }) => {
        const r = await resolveWatch(ctx, input.id);
        if (!r.ok)
          throw new TRPCError({ code: "NOT_FOUND", message: r.reason });
        return r;
      }),
    remove: assistantProcedure
      .input(z.object({ id: zId }))
      .mutation(async ({ ctx, input }) => {
        const r = await forget(ctx, input.id);
        if (!r.ok)
          throw new TRPCError({ code: "NOT_FOUND", message: r.reason });
        return r;
      }),
    removeAllMine: assistantProcedure
      .input(z.object({ confirm: z.literal("DELETE") }))
      .mutation(({ ctx }) => forgetAllMine(ctx)),
  }),
});
