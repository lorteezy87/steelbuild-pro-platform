import { and, eq, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { procoreLinks, procoreRecords } from "../../../drizzle/schema";
import { db } from "../../db";
import { ProcoreError, procoreList } from "./client";
import { procoreConfig } from "./config";
import {
  flagMissing,
  withheldIds,
  PROCORE_KINDS,
  PROCORE_PATHS,
  toRecord,
  type ProcoreKind,
  type ProcoreRecord,
} from "./records";
import { accessTokenFor } from "./tokens";

/** A refusal written for the person who pressed Refresh, safe to show as it is. */
export class SyncRefused extends Error {}

/**
 * What the office sees when part of a refresh fails. Procore's own refusals (expired sign-in, no access) are
 * written for people and shown as they are; anything else (a database or code fault) is logged here and
 * replaced with a plain line, so internal detail never reaches the job's Procore page.
 */
const message = (error: unknown) => {
  if (error instanceof ProcoreError || error instanceof SyncRefused)
    return error.message.slice(0, 200);
  console.error(
    "[procore] refresh step failed:",
    error instanceof Error
      ? `${error.name}: ${error.message}`.slice(0, 300)
      : "unknown"
  );
  return "Not read this time; try again in a few minutes.";
};

/**
 * Refresh one job's copy of its Procore RFIs, submittals and drawings. Each kind stands alone: a tool the
 * person cannot see in Procore leaves that kind as it was and is reported, and the others still update.
 */
export async function syncProject(projectId: number) {
  const config = procoreConfig();
  if (!config) throw new SyncRefused("Procore is not set up on this server.");
  const d = await db();
  const [link] = await d
    .select()
    .from(procoreLinks)
    .where(eq(procoreLinks.projectId, projectId))
    .limit(1);
  if (!link)
    throw new SyncRefused("This job is not linked to a Procore project.");
  // Two people pressing the button, or the button and the schedule, must not hammer Procore.
  if (link.lastSyncAt && Date.now() - link.lastSyncAt.getTime() < 60_000)
    throw new SyncRefused(
      "This job was refreshed from Procore less than a minute ago."
    );
  const counts: Partial<Record<ProcoreKind, number>> = {};
  const problems: string[] = [];
  try {
    const token = await accessTokenFor(config, link.linkedByUserId);
    for (const kind of PROCORE_KINDS) {
      try {
        const spec = PROCORE_PATHS[kind];
        const { rows, truncated } = await procoreList<unknown>(
          config,
          token,
          spec.path(link.procoreProjectId),
          { companyId: link.procoreCompanyId, query: spec.query }
        );
        const records = rows
          .map(r => toRecord(kind, r))
          .filter((r): r is ProcoreRecord => !!r);
        await store(
          projectId,
          kind,
          records,
          !truncated,
          withheldIds(kind, rows)
        );
        if (flagMissing(kind, rows))
          problems.push(
            `${kind}: Procore did not say which are private, so none were copied`
          );
        counts[kind] = records.length;
        if (truncated)
          problems.push(`${kind}: only the first ${records.length} were read`);
      } catch (error) {
        problems.push(`${kind}: ${message(error)}`);
      }
    }
  } catch (error) {
    problems.push(message(error));
  }
  await d
    .update(procoreLinks)
    .set({
      lastSyncAt: new Date(),
      lastSyncError: problems.length
        ? problems.join(" · ").slice(0, 500)
        : null,
    })
    .where(eq(procoreLinks.id, link.id));
  return { counts, problems };
}

async function store(
  projectId: number,
  kind: ProcoreKind,
  records: ProcoreRecord[],
  complete: boolean,
  /** Items Procore now marks private. Copies kept from before are removed even on a partial read. */
  hidden: string[] = []
) {
  const d = await db();
  const syncedAt = new Date();
  for (let i = 0; i < records.length; i += 200) {
    const batch = records.slice(i, i + 200);
    await d
      .insert(procoreRecords)
      .values(batch.map(r => ({ ...r, projectId, syncedAt })))
      .onDuplicateKeyUpdate({
        set: Object.fromEntries(
          (
            [
              "number",
              "title",
              "status",
              "dueDate",
              "ballInCourt",
              "revision",
              "discipline",
              "externalUpdatedAt",
              "syncedAt",
            ] as const
          ).map(c => [c, sqlValues(c)])
        ),
      });
  }
  if (hidden.length)
    await d
      .delete(procoreRecords)
      .where(
        and(
          eq(procoreRecords.projectId, projectId),
          eq(procoreRecords.kind, kind),
          inArray(procoreRecords.externalId, hidden)
        )
      );
  // Gone from Procore means gone here, but only when the whole list was read.
  if (!complete) return;
  const keep = records.map(r => r.externalId);
  await d
    .delete(procoreRecords)
    .where(
      and(
        eq(procoreRecords.projectId, projectId),
        eq(procoreRecords.kind, kind),
        keep.length ? notInArray(procoreRecords.externalId, keep) : undefined
      )
    );
}

const sqlValues = (column: string) => sql.raw(`VALUES(\`${column}\`)`);

const STALE_MS = 4 * 60 * 60_000;
const PER_SWEEP = 3;

/** Scheduled: refresh the linked jobs that have gone longest without one, a few per pass. */
export async function sweepProcore() {
  if (!procoreConfig()) return;
  const d = await db();
  const due = await d
    .select({ projectId: procoreLinks.projectId })
    .from(procoreLinks)
    .where(
      or(
        isNull(procoreLinks.lastSyncAt),
        lt(procoreLinks.lastSyncAt, new Date(Date.now() - STALE_MS))
      )
    )
    .orderBy(procoreLinks.lastSyncAt)
    .limit(PER_SWEEP);
  for (const { projectId } of due)
    await syncProject(projectId).catch(e =>
      console.warn(`[procore] job ${projectId}:`, message(e))
    );
}

/** Remove everything copied from Procore for these jobs. Pass the caller's transaction when there is one. */
export async function forgetProjects(
  projectIds: number[],
  within?: Pick<Awaited<ReturnType<typeof db>>, "delete">
) {
  if (!projectIds.length) return;
  const d = within ?? (await db());
  await d
    .delete(procoreRecords)
    .where(inArray(procoreRecords.projectId, projectIds));
  await d
    .delete(procoreLinks)
    .where(inArray(procoreLinks.projectId, projectIds));
}
