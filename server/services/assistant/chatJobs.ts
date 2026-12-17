/**
 * Chat turns run in the background and the screen polls for the answer.
 *
 * A turn can make many lookups and several model calls, which often takes longer than the ~60 s a proxy will
 * hold a request that has sent nothing back (Railway drops it). Starting the turn answers at once with an id;
 * the panel asks for the result every couple of seconds. Same idea as the drawing review, but a chat answer is
 * not kept, so it lives in process memory for a few minutes instead of a table. This relies on one process
 * serving the company, as the drawing review's in-process finish already does.
 */
import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { TrpcContext } from "../../_core/context";
import { tenantStateKey } from "../../tenantState";
import { AssistantError } from "./claude";
import { runChat, type ChatTurn } from "./chat";

type Ctx = TrpcContext & { user: NonNullable<TrpcContext["user"]> };
export type ChatResult = Awaited<ReturnType<typeof runChat>>;
export type ChatJobError = {
  code: AssistantError["code"] | "failed";
  message: string;
};
export type ChatJobView =
  | { status: "running"; startedAt: number }
  | { status: "done"; result: ChatResult }
  | { status: "failed"; error: ChatJobError };

type Job = {
  owner: string;
  startedAt: number;
  finishedAt?: number;
  result?: ChatResult;
  error?: ChatJobError;
};

/** How long a finished answer waits to be picked up. */
export const KEEP_FINISHED_MS = 10 * 60_000;
/** A turn still running after this is treated as lost (the model call itself times out well before). */
export const MAX_RUNNING_MS = 15 * 60_000;
const MAX_JOBS = 500;

const jobs = new Map<string, Job>();
const running = new Set<Promise<unknown>>();

/** The company and person a turn belongs to: an id from another company or person finds nothing. */
const ownerKey = (ctx: Ctx) => `${tenantStateKey()}:user:${ctx.user.id}`;

function sweep(now: number) {
  for (const [id, job] of jobs) {
    const done = job.finishedAt != null;
    if (
      (done && now - job.finishedAt! > KEEP_FINISHED_MS) ||
      (!done && now - job.startedAt > MAX_RUNNING_MS)
    )
      jobs.delete(id);
  }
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

type Run = (
  ctx: Ctx,
  input: { messages: ChatTurn[]; projectId: number | null }
) => Promise<ChatResult>;

/** Start one turn and answer at once with its id. One turn at a time per person. */
export function startChat(
  ctx: Ctx,
  input: { messages: ChatTurn[]; projectId: number | null },
  run: Run = runChat
): { id: string } {
  const now = Date.now();
  sweep(now);
  const owner = ownerKey(ctx);
  for (const job of jobs.values())
    if (job.owner === owner && job.finishedAt == null)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "The assistant is still answering your last question. Wait for it, then ask again.",
      });
  if (jobs.size >= MAX_JOBS)
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "The assistant is busy. Try again in a minute.",
    });

  const id = randomUUID();
  const job: Job = { owner, startedAt: now };
  jobs.set(id, job);
  // Runs after this request has answered; the company context carries over (as for the drawing review).
  const work: Promise<unknown> = run(ctx, input)
    .then(result => {
      job.result = result;
    })
    .catch(error => {
      job.error = toJobError(error);
      if (!(error instanceof AssistantError))
        console.warn(
          "[assistant] chat turn failed:",
          (error as Error)?.name ?? "error"
        );
    })
    .finally(() => {
      job.finishedAt = Date.now();
      running.delete(work);
    });
  running.add(work);
  return { id };
}

/** The turn's state for the person who started it. Unknown, expired or someone else's: not found. */
export function getChat(ctx: Ctx, id: string): ChatJobView {
  sweep(Date.now());
  const job = jobs.get(id);
  if (!job || job.owner !== ownerKey(ctx))
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        "That answer is no longer available (the server restarted or it expired). Ask again.",
    });
  if (job.finishedAt == null)
    return { status: "running", startedAt: job.startedAt };
  // Kept until it expires, so a poll whose reply was lost can ask again.
  return job.error
    ? { status: "failed", error: job.error }
    : { status: "done", result: job.result! };
}

/** Tests and graceful shutdown: wait for turns still running. */
export async function flushChats() {
  while (running.size) await Promise.all([...running]);
}

/** Tests only. */
export function resetChatJobs() {
  jobs.clear();
}
