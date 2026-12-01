import { and, desc, eq, gte, inArray, like, lt } from "drizzle-orm";
import { notifications, settings, users } from "../../drizzle/schema";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import { loadPrefsFor } from "./prefs";
import { queueNotificationEmail } from "./notificationEmail";
import {
  inferNotificationKind,
  NOTIFY_EVENTS,
  NOTIFY_EVENT_KEYS,
  type NotifyEvent,
} from "@shared/prefs";

/** Pure wall-clock decision. Catch up after the chosen hour; claim key prevents repeats and DST duplicates. */
export function digestTiming(
  now: Date,
  digest: { enabled: boolean; hour: number },
  userZone = "",
  orgZone = "America/Phoenix"
): { day: string; due: boolean; zone: string } {
  const zone = [userZone, orgZone, "America/Phoenix"].find(value => {
    if (!value) return false;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  })!;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const p = (type: string) =>
    parts.find(part => part.type === type)?.value ?? "";
  return {
    day: `${p("year")}-${p("month")}-${p("day")}`,
    due: digest.enabled && Number(p("hour")) >= digest.hour,
    zone,
  };
}

export function digestContent(
  rows: { title: string; link: string | null; kind?: NotifyEvent }[]
): string {
  const counts = new Map<NotifyEvent, number>();
  for (const row of rows) {
    const kind = row.kind ?? inferNotificationKind(row.title, row.link ?? "");
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const summary = NOTIFY_EVENTS.filter(e => counts.has(e.key))
    .map(e => `${e.label}: ${counts.get(e.key)}`)
    .join(" · ");
  return rows.length
    ? `${rows.length} unread updates from the previous 24 hours. ${summary}\n${rows
        .slice(0, 4)
        .map(r => `• ${r.title}`)
        .join("\n")}`
    : "No unread updates from the previous 24 hours. You're caught up.";
}

/** Called by the existing five-minute job; no process-local lock is used for correctness. */
export async function runNotificationDigests(): Promise<void> {
  const d = await db(),
    now = new Date();
  const org = await getSetting<{ timezone?: string }>("org", {});
  const people = await d
    .select({ id: users.id })
    .from(users)
    .where(eq(users.isActive, true));
  const prefs = await loadPrefsFor(people.map(u => u.id));
  const cutoff = new Date(now.getTime() - 14 * 86400000);
  // Sidecars are only needed by the 24h digest; leave 14 days for delayed jobs/debugging.
  await d
    .delete(settings)
    .where(and(like(settings.key, "digest:%"), lt(settings.updatedAt, cutoff)));
  await d
    .delete(settings)
    .where(
      and(
        like(settings.key, "notification-kind:%"),
        lt(settings.updatedAt, cutoff)
      )
    );
  for (const person of people) {
    const p = prefs.get(person.id);
    if (!p) continue;
    const timing = digestTiming(
      now,
      p.notifications.digest,
      p.formats.timeZone,
      org.timezone
    );
    if (!timing.due) continue;
    let made: { title: string; body: string; link: string } | null = null;
    await d.transaction(async tx => {
      // INSERT IGNORE is atomic on settings' primary key. Rollback also removes the claim on failure.
      const [claim] = await tx
        .insert(settings)
        .ignore()
        .values({
          key: `digest:${person.id}:${timing.day}`,
          value: { at: now.toISOString(), zone: timing.zone },
        });
      if (claim.affectedRows !== 1) return;
      const rows = await tx
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, person.id),
            eq(notifications.isRead, false),
            gte(notifications.createdAt, new Date(now.getTime() - 86400000)),
            lt(notifications.createdAt, now)
          )
        )
        .orderBy(desc(notifications.createdAt));
      const metadata = rows.length
        ? await tx
            .select()
            .from(settings)
            .where(
              inArray(
                settings.key,
                rows.map(r => `notification-kind:${r.id}`)
              )
            )
        : [];
      const kinds = new Map(
        metadata.map(r => [
          r.key,
          (r.value as { kind?: NotifyEvent } | null)?.kind,
        ])
      );
      const content = rows
        .filter(r => !r.title.startsWith("Daily digest · "))
        .map(r => {
          const kind = kinds.get(`notification-kind:${r.id}`);
          return {
            ...r,
            kind: kind && NOTIFY_EVENT_KEYS.includes(kind) ? kind : undefined,
          };
        });
      // Direct insert intentionally bypasses event toggles: digest.enabled is the only opt-in.
      made = {
        title: `Daily digest · ${timing.day}`,
        body: digestContent(content),
        link: "/settings?notifications=1",
      };
      await tx.insert(notifications).values({ userId: person.id, ...made });
    });
    // Email copy after the digest is saved; emailNotification checks the person's emailDigest switch.
    if (made) queueNotificationEmail([person.id], made, "digest");
  }
}
