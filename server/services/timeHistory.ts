import { randomBytes } from "node:crypto";
import { inArray } from "drizzle-orm";
import {
  projects,
  timeCodes,
  timeEntryHistory,
  users,
} from "../../drizzle/schema";
import { db } from "../db";

type Tx = Parameters<
  Parameters<Awaited<ReturnType<typeof db>>["transaction"]>[0]
>[0];

export type TimeChange = {
  action: "create" | "update" | "delete";
  entryId: number;
  workerId: number;
  projectId: number;
  timeCodeId: number | null;
  entryDate: string;
  /** Null on create. */
  hoursBefore: number | null;
  /** Null on delete. */
  hoursAfter: number | null;
};

/**
 * Adds one history row per change, inside the same transaction as the change itself, so an entry
 * can never change without its record (and no record exists for a change that was rolled back).
 * Names are copied in so the record still reads the same after a person or job is renamed or removed.
 */
export async function recordTimeHistory(
  tx: Tx,
  actor: { id: number; name: string | null },
  source: "crew" | "timesheet",
  changes: TimeChange[]
): Promise<string | null> {
  if (!changes.length) return null;
  const ids = <T>(values: T[]) => Array.from(new Set(values));
  const people = await tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(inArray(users.id, ids(changes.map(c => c.workerId))));
  const jobs = await tx
    .select({ id: projects.id, code: projects.code, name: projects.name })
    .from(projects)
    .where(inArray(projects.id, ids(changes.map(c => c.projectId))));
  const codeIds = ids(
    changes.map(c => c.timeCodeId).filter((x): x is number => x !== null)
  );
  const codes = codeIds.length
    ? await tx
        .select({ id: timeCodes.id, name: timeCodes.name })
        .from(timeCodes)
        .where(inArray(timeCodes.id, codeIds))
    : [];
  const person = (id: number) => {
    const p = people.find(x => x.id === id);
    return (p?.name || p?.email || `Person ${id}`).slice(0, 200);
  };
  const job = (id: number) => {
    const j = jobs.find(x => x.id === id);
    return (j ? `${j.code ?? ""} ${j.name}`.trim() : `Job ${id}`).slice(0, 300);
  };
  const batchId = randomBytes(12).toString("hex");
  const rows = changes.map(c => ({
    batchId,
    action: c.action,
    source,
    entryId: c.entryId,
    actorId: actor.id,
    actorName: (actor.name || `Person ${actor.id}`).slice(0, 200),
    workerId: c.workerId,
    workerName: person(c.workerId),
    projectId: c.projectId,
    projectLabel: job(c.projectId),
    timeCodeId: c.timeCodeId,
    timeCodeName: codes.find(x => x.id === c.timeCodeId)?.name ?? null,
    entryDate: c.entryDate,
    hoursBefore: c.hoursBefore,
    hoursAfter: c.hoursAfter,
  }));
  for (let i = 0; i < rows.length; i += 200)
    await tx.insert(timeEntryHistory).values(rows.slice(i, i + 200));
  return batchId;
}
