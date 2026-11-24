import { and, eq } from "drizzle-orm";
import {
  modelJobs,
  modelWorkspaceEvents,
  modelWorkspacePieces,
  projects,
  users,
} from "../../drizzle/schema";
import {
  recordCurrent,
  workspaceRecordSchema,
  appendWorkspaceEvent,
  type Stage,
  type Workspace,
} from "../../shared/workspace";
import { db } from "../db";
import {
  carriedStage,
  migrateModelHistory,
  originalStageDates,
  saveWorkspaceRecord,
} from "./modelHistory";

/** Exact note the first bulk carry-forward wrote on its milestone copies (dated the day carried instead of the original date). */
const LEGACY_CARRIED_NOTE =
  "Carried forward from the previous drawing version (originally recorded earlier).";

export type CarryForwardResult = {
  datesCorrected: number;
  piecesCarried: number;
  milestonesCarried: number;
  noOriginalDate: number;
  notInCatalog: string[];
  version: number;
};

/**
 * One-time job-wide carry-forward (admin confirmed): every recorded piece whose source changed (drawing re-attached
 * or stair layout updated) starts a new cycle on its current fingerprint and keeps its milestones, dated with the
 * original field dates. Also corrects the dates on milestone copies written by the earlier bulk carry-forward.
 * Pieces no longer in the catalog are left untouched and reported. All-or-nothing in one transaction.
 */
export async function carryForwardJob(
  projectId: number,
  userId: number,
  note: string,
  dryRun = false
): Promise<CarryForwardResult> {
  const { jobCatalog, jobData } = await import("../routers/model");
  const d = await db();
  const run = async (
    tx: Parameters<Parameters<typeof d.transaction>[0]>[0]
  ) => {
    const [p] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1)
      .for("update");
    if (!p) throw new Error(`job ${projectId} not found`);
    const [u] = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u) throw new Error(`user ${userId} not found`);
    const who = { id: u.id, name: (u.name || `User ${u.id}`).slice(0, 200) };
    const job = await migrateModelHistory(tx, projectId);
    const data = jobData.parse(job?.data ?? {});
    const rows = await tx
      .select()
      .from(modelWorkspacePieces)
      .where(eq(modelWorkspacePieces.projectId, projectId));
    let workspace: Workspace = Object.fromEntries(
      rows.map(r => [r.pieceKey, workspaceRecordSchema.parse(r.state)])
    );
    const keys = Object.keys(workspace);
    const { catalog } = await jobCatalog(tx, projectId, data, keys);
    const originals = await originalStageDates(tx, projectId, keys);

    // 1. Correct earlier carry-forward copies to their original field dates.
    let datesCorrected = 0;
    const events = await tx
      .select()
      .from(modelWorkspaceEvents)
      .where(eq(modelWorkspaceEvents.projectId, projectId));
    for (const e of events) {
      const ev = e.event as {
        action: { kind: string; stage?: Stage; date?: string; note?: string };
      };
      if (
        ev.action.kind !== "stage" ||
        ev.action.note !== LEGACY_CARRIED_NOTE ||
        !ev.action.stage
      )
        continue;
      const original = originals.get(e.pieceKey)?.[ev.action.stage];
      if (!original) continue;
      const fixed = {
        ...ev,
        action: {
          ...ev.action,
          date: original,
          note: `Carried forward from the previous version (originally recorded ${original}).`,
        },
      };
      await tx
        .update(modelWorkspaceEvents)
        .set({ event: fixed })
        .where(
          and(
            eq(modelWorkspaceEvents.id, e.id),
            eq(modelWorkspaceEvents.projectId, projectId)
          )
        );
      datesCorrected++;
    }

    // 2. Carry forward every out-of-date record that still has a piece in the catalog.
    const at = new Date().toISOString();
    const today = at.slice(0, 10);
    const notInCatalog: string[] = [];
    const changed = new Set<string>();
    let milestonesCarried = 0,
      noOriginalDate = 0;
    for (const key of keys) {
      const piece = catalog.get(key);
      if (!piece) {
        notInCatalog.push(key);
        continue;
      }
      if (piece.imported || recordCurrent(workspace[key], piece.fingerprint))
        continue;
      const prior = Object.entries(workspace[key].stages)
        .filter(([, v]) => v)
        .map(([k]) => k as Stage);
      workspace = appendWorkspaceEvent(
        workspace,
        piece,
        { kind: "rebase", note, documents: [] },
        who,
        at
      );
      for (const stage of prior) {
        const original = originals.get(key)?.[stage];
        if (!original) noOriginalDate++;
        workspace = appendWorkspaceEvent(
          workspace,
          piece,
          carriedStage(stage, original, today),
          who,
          at
        );
        milestonesCarried++;
      }
      changed.add(key);
    }
    for (const key of changed)
      await saveWorkspaceRecord(tx, projectId, key, workspace[key]);
    let version = job?.version ?? 0;
    if (changed.size || datesCorrected) {
      version += 1;
      if (job)
        await tx
          .update(modelJobs)
          .set({ version, updatedBy: userId })
          .where(eq(modelJobs.projectId, projectId));
    }
    const result = {
      datesCorrected,
      piecesCarried: changed.size,
      milestonesCarried,
      noOriginalDate,
      notInCatalog,
      version,
    };
    if (dryRun) throw Object.assign(new Error("dry run"), { result });
    return result;
  };
  try {
    return await d.transaction(run);
  } catch (e) {
    if (dryRun && (e as { result?: CarryForwardResult }).result)
      return (e as { result: CarryForwardResult }).result;
    throw e;
  }
}
