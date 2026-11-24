import { tenantStateKey } from "../tenantState";
import { sharedHosting } from "../tenancy";
import { eq } from "drizzle-orm";
import { calendarExceptions, calendars } from "../../drizzle/schema";
import { WorkCalendar, todayIn } from "../engine/calendar";
import { db } from "../db";
import { getSetting } from "../bootstrap";

const caches = new Map<
  string,
  Map<number, { at: number; cal: WorkCalendar }>
>();
function calendarCache() {
  // Other replicas cannot invalidate this process. Read current calendars in shared mode.
  if (sharedHosting())
    return new Map<number, { at: number; cal: WorkCalendar }>();
  const key = tenantStateKey();
  let cache = caches.get(key);
  if (!cache) {
    cache = new Map();
    caches.set(key, cache);
  }
  return cache;
}
const TTL = 60_000;
const MAX_CALENDARS = 200;
const defaults = new Map<string, { at: number; id: number | null }>();

export function invalidateCalendars() {
  caches.delete(tenantStateKey());
  defaults.delete(tenantStateKey());
}

async function resolveDefaultId(): Promise<number | null> {
  const key = tenantStateKey();
  const defaultId = sharedHosting() ? undefined : defaults.get(key);
  if (defaultId && Date.now() - defaultId.at < TTL) return defaultId.id;
  const d = await db();
  const rows = await d.select().from(calendars);
  const id = rows.find(r => r.isDefault)?.id ?? rows[0]?.id ?? null;
  if (!sharedHosting()) defaults.set(key, { at: Date.now(), id });
  return id;
}

export async function getCalendar(
  calendarId: number | null | undefined
): Promise<WorkCalendar> {
  return loadCalendar(calendarId, false);
}

async function loadCalendar(
  calendarId: number | null | undefined,
  triedFallback: boolean
): Promise<WorkCalendar> {
  const cache = calendarCache();
  for (const [key, value] of cache)
    if (Date.now() - value.at >= TTL) cache.delete(key);
  const id = calendarId ?? (await resolveDefaultId());
  if (id == null)
    return new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 });
  const hit = cache.get(id);
  if (hit) {
    cache.delete(id);
    cache.set(id, hit);
    return hit.cal;
  }
  const d = await db();
  const [row] = await d
    .select()
    .from(calendars)
    .where(eq(calendars.id, id))
    .limit(1);
  if (!row) {
    cache.delete(id);
    defaults.delete(tenantStateKey());
    // A concurrently deleted default must not recurse forever through its cached ID.
    if (triedFallback)
      return new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 });
    return loadCalendar(null, true);
  }
  const ex = await d
    .select()
    .from(calendarExceptions)
    .where(eq(calendarExceptions.calendarId, id));
  const cal = new WorkCalendar({
    workDays: row.workDays,
    hoursPerDay: row.hoursPerDay,
    exceptions: ex.map(e => ({ date: e.date, isWorking: e.isWorking })),
  });
  cache.set(id, { at: Date.now(), cal });
  while (cache.size > MAX_CALENDARS) cache.delete(cache.keys().next().value!);
  return cal;
}

export async function orgToday(): Promise<string> {
  const org = await getSetting<{ timezone?: string }>("org", {});
  return todayIn(org.timezone || "America/Phoenix");
}
