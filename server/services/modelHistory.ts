import { and, asc, eq, gt, inArray, lte } from "drizzle-orm";
import {
  modelJobs,
  modelWorkspacePieces,
  modelWorkspaceEvents,
} from "../../drizzle/schema";
import {
  workspaceSchema,
  workspaceRecordSchema,
  type Workspace,
  type WorkspaceRecord,
  type WorkspaceAction,
  type Stage,
} from "../../shared/workspace";
import type { Db } from "../db";
export type HistoryTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Caller holds project lock. All inserts and removing legacy JSON commit together. No truncation or best-effort parsing. */
export async function migrateModelHistory(tx: HistoryTx, projectId: number) {
  const [job] = await tx
    .select()
    .from(modelJobs)
    .where(eq(modelJobs.projectId, projectId))
    .limit(1)
    .for("update");
  if (!job || !Object.prototype.hasOwnProperty.call(job.data, "workspace"))
    return job;
  const workspace = workspaceSchema.parse(job.data.workspace ?? {});
  for (const [pieceKey, record] of Object.entries(workspace)) {
    await tx
      .insert(modelWorkspacePieces)
      .values({ projectId, pieceKey, state: { ...record, events: [] } });
    // Legacy had no cross-piece sequence. Preserve each piece's exact order, deterministically grouped by stored key order.
    for (let offset = 0; offset < record.events.length; offset += 50) {
      await tx
        .insert(modelWorkspaceEvents)
        .values(
          record.events
            .slice(offset, offset + 50)
            .map(event => ({ projectId, pieceKey, event }))
        );
    }
  }
  const { workspace: _legacy, ...data } = job.data;
  await tx
    .update(modelJobs)
    .set({ data })
    .where(eq(modelJobs.projectId, projectId));
  return { ...job, data };
}
export async function loadWorkspace(
  d: Db | HistoryTx,
  projectId: number,
  keys: string[]
): Promise<Workspace> {
  if (!keys.length) return {};
  const rows = await d
    .select()
    .from(modelWorkspacePieces)
    .where(
      and(
        eq(modelWorkspacePieces.projectId, projectId),
        inArray(modelWorkspacePieces.pieceKey, keys)
      )
    );
  return Object.fromEntries(
    rows.map(r => [r.pieceKey, workspaceRecordSchema.parse(r.state)])
  );
}
export async function saveWorkspaceRecord(
  tx: HistoryTx,
  projectId: number,
  pieceKey: string,
  record: WorkspaceRecord
) {
  for (const event of record.events)
    await tx
      .insert(modelWorkspaceEvents)
      .values({ projectId, pieceKey, event });
  const state = { ...record, events: [] };
  await tx
    .insert(modelWorkspacePieces)
    .values({ projectId, pieceKey, state })
    .onDuplicateKeyUpdate({ set: { state } });
}
export async function historyPage(
  d: Db | HistoryTx,
  projectId: number,
  afterId: number,
  limit: number,
  pieceKey?: string,
  throughId?: number
) {
  const rows = await d
    .select()
    .from(modelWorkspaceEvents)
    .where(
      and(
        eq(modelWorkspaceEvents.projectId, projectId),
        gt(modelWorkspaceEvents.id, afterId),
        pieceKey ? eq(modelWorkspaceEvents.pieceKey, pieceKey) : undefined,
        throughId === undefined
          ? undefined
          : lte(modelWorkspaceEvents.id, throughId)
      )
    )
    .orderBy(asc(modelWorkspaceEvents.id))
    .limit(Math.min(limit, 100) + 1);
  const hasMore = rows.length > limit;
  const events = rows
    .slice(0, limit)
    .map(r => ({
      ...r,
      event: workspaceRecordSchema.shape.events.element.parse(r.event),
    }));
  return { events, nextCursor: hasMore ? events.at(-1)!.id : null };
}
/** Notes written on milestones re-recorded by a carry-forward; such events are copies, not original field records. */
export const CARRIED_NOTE_PREFIX = "Carried forward from the previous";
export function carriedStage(
  stage: Stage,
  original: string | undefined,
  fallback: string
): WorkspaceAction {
  return {
    kind: "stage",
    stage,
    done: true,
    date: original ?? fallback,
    documents: [],
    note: original
      ? `Carried forward from the previous version (originally recorded ${original}).`
      : "Carried forward from the previous version (original date not found; dated when carried).",
  };
}
/**
 * Per piece, the work date of each milestone as it was originally recorded in the field: the latest genuine
 * stage event (not a carry-forward copy) per stage, cleared again if a later genuine event set it not-done.
 */
export async function originalStageDates(
  d: Db | HistoryTx,
  projectId: number,
  keys: string[]
) {
  const out = new Map<string, Partial<Record<Stage, string>>>();
  for (let i = 0; i < keys.length; i += 500) {
    const rows = await d
      .select()
      .from(modelWorkspaceEvents)
      .where(
        and(
          eq(modelWorkspaceEvents.projectId, projectId),
          inArray(modelWorkspaceEvents.pieceKey, keys.slice(i, i + 500))
        )
      )
      .orderBy(asc(modelWorkspaceEvents.id));
    for (const r of rows) {
      const a = (
        r.event as {
          action?: {
            kind?: string;
            stage?: Stage;
            done?: boolean;
            date?: string;
            note?: string;
          };
        }
      ).action;
      if (
        a?.kind !== "stage" ||
        !a.stage ||
        (a.note ?? "").startsWith(CARRIED_NOTE_PREFIX)
      )
        continue;
      const m = out.get(r.pieceKey) ?? {};
      if (a.done && a.date) m[a.stage] = a.date;
      else delete m[a.stage];
      out.set(r.pieceKey, m);
    }
  }
  return out;
}
