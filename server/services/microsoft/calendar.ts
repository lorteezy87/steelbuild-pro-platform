import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import {
  calendarEvents,
  calendarSubscriptions,
  deliveries,
  projects,
  tasks,
  users,
} from "../../../drizzle/schema";
import {
  calendarEntries,
  nextDay,
  type CalendarSource,
} from "../../../shared/calendarFeed";
import { db } from "../../db";
import { visibleProjects } from "../../security/guard";
import { accessTokenFor, ConnectError } from "../connect/oauth";
import { providerConfig } from "../connect/providers";
import { graphDelete, graphGet, graphId, graphWrite } from "./graph";

const PROVIDER = "microsoft" as const;
/** This app writes only to a calendar of its own, never to the person's main calendar. */
export const CALENDAR_NAME = "SteelBuild Pro";

const fingerprint = (entry: CalendarSource) =>
  createHash("sha256")
    .update(`${entry.day}\n${entry.title}\n${entry.notes}`)
    .digest("hex");

const eventBody = (entry: CalendarSource) => ({
  subject: entry.title,
  body: { contentType: "text", content: entry.notes },
  isAllDay: true,
  start: { dateTime: `${entry.day}T00:00:00`, timeZone: "UTC" },
  end: { dateTime: `${nextDay(entry.day)}T00:00:00`, timeZone: "UTC" },
  showAs: "free",
  isReminderOn: false,
});

async function ensureCalendar(token: string): Promise<string> {
  const list = await graphGet<{ value?: { id?: string; name?: string }[] }>(
    token,
    "/me/calendars",
    { $select: "id,name", $top: "100" }
  );
  const found = list.value?.find(c => c.name === CALENDAR_NAME && c.id);
  if (found?.id) return found.id;
  const made = await graphWrite<{ id?: string }>(
    token,
    "POST",
    "/me/calendars",
    { name: CALENDAR_NAME }
  );
  if (!made.id)
    throw new ConnectError("Microsoft 365 did not create the calendar.", 502);
  return made.id;
}

/** What this job would put on a calendar today. */
export async function jobCalendarEntries(projectId: number) {
  const d = await db();
  const [job] = await d
    .select({ code: projects.code, name: projects.name })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!job) return null;
  const loads = await d
    .select({
      id: deliveries.id,
      loadNumber: deliveries.loadNumber,
      description: deliveries.description,
      needDate: deliveries.needDate,
      promisedDate: deliveries.promisedDate,
      receivedDate: deliveries.receivedDate,
      status: deliveries.status,
    })
    .from(deliveries)
    .where(eq(deliveries.projectId, projectId));
  const marks = await d
    .select({
      id: tasks.id,
      name: tasks.name,
      wbs: tasks.wbs,
      startDate: tasks.startDate,
      finishDate: tasks.finishDate,
      percentComplete: tasks.percentComplete,
    })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.kind, "milestone")))
    .orderBy(asc(tasks.sortOrder));
  return calendarEntries(job, loads, marks);
}

async function mappings(userId: number, projectId: number) {
  const d = await db();
  return d
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, userId),
        eq(calendarEvents.provider, PROVIDER),
        eq(calendarEvents.projectId, projectId)
      )
    );
}

/**
 * Bring one person's calendar in line with one job: add what is new, change what moved, remove what
 * is gone. Entries that have not changed are not touched.
 */
export async function syncJobCalendar(userId: number, projectId: number) {
  const config = providerConfig(PROVIDER);
  if (!config)
    throw new ConnectError(
      "Microsoft 365 is not set up on this server yet.",
      400
    );
  const d = await db();
  const entries = (await jobCalendarEntries(projectId)) ?? [];
  const token = await accessTokenFor(config, userId);
  const calendarId = graphId(await ensureCalendar(token));
  const existing = await mappings(userId, projectId);
  const known = new Map(
    existing.map(m => [`${m.sourceType}:${m.sourceId}`, m])
  );
  const result = { added: 0, changed: 0, removed: 0 };
  for (const entry of entries) {
    const key = `${entry.type}:${entry.id}`;
    const contentHash = fingerprint(entry);
    const mapped = known.get(key);
    known.delete(key);
    if (mapped?.contentHash === contentHash) continue;
    let externalId: string | undefined;
    if (mapped)
      try {
        await graphWrite(
          token,
          "PATCH",
          `/me/events/${graphId(mapped.externalId)}`,
          eventBody(entry)
        );
        externalId = mapped.externalId;
        result.changed++;
      } catch (error) {
        // The person deleted the entry in Outlook: put it back.
        if (!(error instanceof ConnectError) || error.status !== 404)
          throw error;
      }
    if (!externalId) {
      const made = await graphWrite<{ id?: string }>(
        token,
        "POST",
        `/me/calendars/${calendarId}/events`,
        eventBody(entry)
      );
      if (!made.id) continue;
      externalId = made.id;
      result.added++;
    }
    await d
      .insert(calendarEvents)
      .values({
        userId,
        provider: PROVIDER,
        projectId,
        sourceType: entry.type,
        sourceId: entry.id,
        externalId,
        contentHash,
      })
      .onDuplicateKeyUpdate({ set: { externalId, contentHash, projectId } });
  }
  // Received, finished, deleted or undated since last time: off the calendar.
  for (const gone of known.values()) {
    await graphDelete(token, `/me/events/${graphId(gone.externalId)}`);
    await d.delete(calendarEvents).where(eq(calendarEvents.id, gone.id));
    result.removed++;
  }
  return { ...result, total: entries.length };
}

/** Take a job off a person's calendar. With `remote` false only this app's own records are removed. */
export async function removeJobCalendar(
  userId: number,
  projectId: number,
  remote = true
) {
  const d = await db();
  const existing = await mappings(userId, projectId);
  if (remote && existing.length) {
    const config = providerConfig(PROVIDER);
    if (config) {
      const token = await accessTokenFor(config, userId).catch(() => null);
      if (token)
        for (const event of existing)
          await graphDelete(
            token,
            `/me/events/${graphId(event.externalId)}`
          ).catch(() => undefined);
    }
  }
  await d
    .delete(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, userId),
        eq(calendarEvents.provider, PROVIDER),
        eq(calendarEvents.projectId, projectId)
      )
    );
  await d
    .delete(calendarSubscriptions)
    .where(
      and(
        eq(calendarSubscriptions.userId, userId),
        eq(calendarSubscriptions.provider, PROVIDER),
        eq(calendarSubscriptions.projectId, projectId)
      )
    );
}

/**
 * A job is going away: take its entries off every subscriber's calendar while this app still knows
 * which entries are its own. Best effort. A person whose sign-in has lapsed keeps the entries, and
 * can delete the "SteelBuild Pro" calendar themselves.
 */
export async function removeJobCalendarForAll(projectId: number) {
  const d = await db();
  const people = await d
    .selectDistinct({ userId: calendarSubscriptions.userId })
    .from(calendarSubscriptions)
    .where(
      and(
        eq(calendarSubscriptions.provider, PROVIDER),
        eq(calendarSubscriptions.projectId, projectId)
      )
    );
  for (const person of people)
    await removeJobCalendar(person.userId, projectId).catch(() => undefined);
}

const message = (error: unknown) =>
  (error instanceof ConnectError
    ? error.message
    : "Microsoft 365 could not be reached."
  ).slice(0, 500);

/** Sync, and record on the subscription when it last ran and whether it worked. */
export async function runSubscription(userId: number, projectId: number) {
  const d = await db();
  const where = and(
    eq(calendarSubscriptions.userId, userId),
    eq(calendarSubscriptions.provider, PROVIDER),
    eq(calendarSubscriptions.projectId, projectId)
  );
  try {
    const result = await syncJobCalendar(userId, projectId);
    await d
      .update(calendarSubscriptions)
      .set({ lastSyncAt: new Date(), lastSyncError: null })
      .where(where);
    return result;
  } catch (error) {
    await d
      .update(calendarSubscriptions)
      .set({ lastSyncAt: new Date(), lastSyncError: message(error) })
      .where(where);
    throw error;
  }
}

const STALE_MS = 4 * 60 * 60_000;
const PER_SWEEP = 5;

/**
 * Scheduled: refresh the calendars that have gone longest without it, a few per pass. A person who
 * can no longer see a job, or is no longer active, has it taken off their calendar.
 */
export async function sweepCalendars() {
  if (!providerConfig(PROVIDER)) return;
  const d = await db();
  const due = await d
    .select()
    .from(calendarSubscriptions)
    .where(
      and(
        eq(calendarSubscriptions.provider, PROVIDER),
        or(
          isNull(calendarSubscriptions.lastSyncAt),
          lt(calendarSubscriptions.lastSyncAt, new Date(Date.now() - STALE_MS))
        )
      )
    )
    .orderBy(calendarSubscriptions.lastSyncAt)
    .limit(PER_SWEEP);
  if (!due.length) return;
  const people = await d
    .select()
    .from(users)
    .where(
      inArray(
        users.id,
        due.map(s => s.userId)
      )
    );
  for (const subscription of due) {
    const user = people.find(p => p.id === subscription.userId);
    try {
      const allowed =
        user?.isActive &&
        (
          await visibleProjects({ user, req: {} } as Parameters<
            typeof visibleProjects
          >[0])
        ).includes(subscription.projectId);
      if (!allowed) {
        await removeJobCalendar(subscription.userId, subscription.projectId);
        continue;
      }
      await runSubscription(subscription.userId, subscription.projectId);
    } catch (error) {
      console.warn(
        `[calendar] user ${subscription.userId} job ${subscription.projectId}: ${message(error)}`
      );
    }
  }
}
