/**
 * Assistant work (chat turns, daily report drafts) runs in the background and the screen polls for the answer.
 *
 * A turn can make many lookups and several model calls, which often takes longer than the ~60 s a proxy will
 * hold a request that has sent nothing back (Railway drops it). Starting the work answers at once with an id;
 * the panel asks for the result every couple of seconds.
 *
 * The work and its answer are recorded in the company's database (`assistant_jobs`), never in process memory:
 * the live service runs more than one process, and each poll may reach any of them. The process doing the work
 * renews a heartbeat, so the others can tell work in progress from work cut off by a restart.
 */
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { assistantJobs } from "../../../drizzle/schema";
import type { TrpcContext } from "../../_core/context";
import { db } from "../../db";
import { AssistantError } from "./claude";
import { runChat, type ChatTurn } from "./chat";

type Ctx = TrpcContext & { user: NonNullable<TrpcContext["user"]> };
export type ChatResult = Awaited<ReturnType<typeof runChat>>;
export type ChatJobError = {
  code: AssistantError["code"] | "failed";
  message: string;
};
export type JobView<T> =
  | { status: "running"; startedAt: number }
  | { status: "done"; result: T }
  | { status: "failed"; error: ChatJobError };
export type ChatJobView = JobView<ChatResult>;

/** How long a finished answer waits to be picked up. A phone in a pocket stops asking until it is opened again. */
export const KEEP_FINISHED_MS = 60 * 60_000;
export const BEAT_MS = 10_000;
/** Running work with no heartbeat for this long was cut off by a restart or deploy. */
export const LOST_MS = 60_000;

const running = new Set<Promise<unknown>>();

const isLost = (job: { finishedAt: number | null; beatAt: number }) =>
  job.finishedAt == null && Date.now() - job.beatAt > LOST_MS;

const isDuplicate = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "ER_DUP_ENTRY" || err?.cause?.code === "ER_DUP_ENTRY";
};

/** Delete answers past their time and work that was cut off long ago. Runs in the five-minute sweep. */
export async function purgeAssistantJobs() {
  const before = Date.now() - KEEP_FINISHED_MS;
  await (await db())
    .delete(assistantJobs)
    .where(
      or(
        lt(assistantJobs.finishedAt, before),
        and(isNull(assistantJobs.finishedAt), lt(assistantJobs.beatAt, before))
      )
    );
}

/** Words for the person who asked. A provider's raw reply or a stack never reaches the screen. */
function toJobError(error: unknown): ChatJobError {
  if (error instanceof AssistantError)
    return { code: error.code, message: error.message };
  if (error instanceof TRPCError && error.code !== "INTERNAL_SERVER_ERROR")
    return { code: "failed", message: error.message };
  return {
    code: "failed",
    message: "The assistant could not finish that answer. Try again.",
  };
}

/**
 * Start one piece of assistant work and answer at once with its id. One at a time per person and kind
 * (a chat turn, a daily report draft), whichever process the request reaches.
 */
export async function startJob<T>(
  ctx: Ctx,
  kind: string,
  run: () => Promise<T>,
  busyMessage: string
): Promise<{ id: string }> {
  const d = await db();
  const id = randomUUID();
  const activeKey = `${ctx.user.id}:${kind}`;
  // Work cut off by a restart no longer holds the person's turn.
  await d
    .update(assistantJobs)
    .set({ activeKey: null })
    .where(
      and(
        eq(assistantJobs.activeKey, activeKey),
        lt(assistantJobs.beatAt, Date.now() - LOST_MS)
      )
    );
  const now = Date.now();
  try {
    await d.insert(assistantJobs).values({
      id,
      userId: ctx.user.id,
      kind,
      activeKey,
      startedAt: now,
      beatAt: now,
    });
  } catch (error) {
    if (isDuplicate(error))
      throw new TRPCError({ code: "CONFLICT", message: busyMessage });
    throw error;
  }

  const beat = setInterval(() => {
    d.update(assistantJobs)
      .set({ beatAt: Date.now() })
      .where(eq(assistantJobs.id, id))
      .catch(() => {
        // The next beat tries again; several have to fail before the work counts as lost.
      });
  }, BEAT_MS);
  beat.unref();
  const finish = (outcome: { result: unknown } | { error: ChatJobError }) =>
    d
      .update(assistantJobs)
      .set({ ...outcome, activeKey: null, finishedAt: Date.now() })
      .where(eq(assistantJobs.id, id));

  // Runs after this request has answered; the company context carries over (as for the drawing review).
  const work: Promise<unknown> = run()
    .then(result => finish({ result }))
    .catch(error => {
      if (!(error instanceof AssistantError))
        console.warn(
          `[assistant] ${kind} failed:`,
          (error as Error)?.name ?? "error"
        );
      return finish({ error: toJobError(error) });
    })
    // The database is unreachable: with the heartbeat stopped, the work soon reads as cut off.
    .catch(error =>
      console.warn(
        `[assistant] ${kind} outcome not saved:`,
        (error as Error)?.name ?? "error"
      )
    )
    .finally(() => {
      clearInterval(beat);
      running.delete(work);
    });
  running.add(work);
  return { id };
}

/** The work's state for the person who started it. Unknown, expired, another kind or someone else's: not found. */
export async function getJob<T>(
  ctx: Ctx,
  kind: string,
  id: string
): Promise<JobView<T>> {
  const [job] = await (
    await db()
  )
    .select()
    .from(assistantJobs)
    .where(
      and(
        eq(assistantJobs.id, id),
        eq(assistantJobs.userId, ctx.user.id),
        eq(assistantJobs.kind, kind)
      )
    )
    .limit(1);
  if (
    !job ||
    (job.finishedAt != null && Date.now() - job.finishedAt > KEEP_FINISHED_MS)
  )
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That answer has expired. Ask again.",
    });
  if (isLost(job))
    return {
      status: "failed",
      error: {
        code: "failed",
        message:
          "An app update interrupted this before it finished. Try again.",
      },
    };
  if (job.finishedAt == null)
    return { status: "running", startedAt: job.startedAt };
  // Kept until it expires, so a poll whose reply was lost can ask again.
  return job.error
    ? { status: "failed", error: job.error as ChatJobError }
    : { status: "done", result: job.result as T };
}

type Run = (
  ctx: Ctx,
  input: { messages: ChatTurn[]; projectId: number | null }
) => Promise<ChatResult>;

/** Start one chat turn. One turn at a time per person. */
export const startChat = (
  ctx: Ctx,
  input: { messages: ChatTurn[]; projectId: number | null },
  run: Run = runChat
) =>
  startJob(
    ctx,
    "chat",
    () => run(ctx, input),
    "The assistant is still answering your last question. Wait for it, then ask again."
  );

export const getChat = (ctx: Ctx, id: string): Promise<ChatJobView> =>
  getJob<ChatResult>(ctx, "chat", id);

/** Tests: wait for this process's turns still running. */
export async function flushChats() {
  while (running.size) await Promise.all([...running]);
}
