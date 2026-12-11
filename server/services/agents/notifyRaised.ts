import { eq, inArray } from "drizzle-orm";
import { agentItems, projects, users } from "../../../drizzle/schema";
import type { User } from "../../../drizzle/schema";
import {
  inferNotificationKind,
  wantsNotification,
  type NotifyEvent,
} from "../../../shared/prefs";
import type { Db } from "../../db";
import { loadSecurity } from "../../security/guard";
import { notifyUsers } from "../events";
import { loadPrefsFor } from "../prefs";
import { access } from "./actions";

type Row = typeof agentItems.$inferSelect;

/** One person gets at most this many separate flags from a run; past it, one summary line instead. */
export const MAX_PER_PERSON = 5;

/** Worth interrupting someone for: high severity, or a proposal waiting on a decision. */
export function worthNotifying(r: Pick<Row, "severity" | "action">) {
  return r.severity === "high" || r.action != null;
}

/** The preference category a flag falls under, so the person's Settings switches apply to it. */
export function kindFor(r: Pick<Row, "agent" | "title" | "link">): NotifyEvent {
  if (r.agent === "delivery") return "delivery_late";
  if (r.agent === "drawings") return "drawing_review";
  return inferNotificationKind(r.title, r.link ?? "");
}

/**
 * Tells people about flags the agents just raised (new, or back after clearing). Before this, a raised flag only sat
 * on the Agents screen: the bell never heard about it. Goes to the flag's owner, else the job's PM, else the active
 * admins; only to people who can see the flag, through the same preference filter as every other notification.
 * Returns the notifications sent per user id.
 */
export async function notifyRaised(
  d: Db,
  itemIds: number[]
): Promise<Map<number, number>> {
  const sent = new Map<number, number>();
  if (!itemIds.length) return sent;
  const rows = (
    await d.select().from(agentItems).where(inArray(agentItems.id, itemIds))
  ).filter(r => r.status === "open" && worthNotifying(r));
  if (!rows.length) return sent;

  const jobIds = Array.from(
    new Set(rows.map(r => r.projectId).filter((x): x is number => x != null))
  );
  const managers = new Map(
    (jobIds.length
      ? await d
          .select({ id: projects.id, managerId: projects.managerId })
          .from(projects)
          .where(inArray(projects.id, jobIds))
      : []
    ).map(j => [j.id, j.managerId])
  );
  const people = new Map(
    (await d.select().from(users).where(eq(users.isActive, true))).map(u => [
      u.id,
      u as User,
    ])
  );
  const admins = Array.from(people.values())
    .filter(u => u.role === "admin")
    .map(u => u.id);

  const forPerson = new Map<number, Row[]>();
  for (const r of rows) {
    const first =
      r.ownerUserId ?? (r.projectId != null ? managers.get(r.projectId) : null);
    const to = first != null && people.has(first) ? [first] : admins;
    for (const id of to) forPerson.set(id, [...(forPerson.get(id) ?? []), r]);
  }

  const prefs = await loadPrefsFor(Array.from(forPerson.keys()));
  for (const [userId, list] of forPerson) {
    const person = people.get(userId);
    if (!person) continue;
    const s = await loadSecurity(person);
    const p = prefs.get(userId);
    // Settings first, so the "N more" line counts only categories the person still wants.
    const visible = list
      .filter(r => access(s, r).see && (!p || wantsNotification(p, kindFor(r))))
      .sort((a, b) => b.score - a.score);
    if (!visible.length) continue;
    const one = visible.slice(0, MAX_PER_PERSON);
    let n = 0;
    for (const r of one) {
      const got = await notifyUsers(
        [userId],
        {
          title: `Agent flag: ${r.title}`.slice(0, 255),
          body: r.detail ?? r.why.slice(0, 500),
          link: r.link ?? "/agents",
        },
        kindFor(r)
      );
      n += got.length;
    }
    const rest = visible.length - one.length;
    if (rest > 0) {
      const got = await notifyUsers(
        [userId],
        {
          title: `${rest} more agent flag${rest === 1 ? "" : "s"} raised`,
          body: "Open Agents to see every flag raised in the last run.",
          link: "/agents",
        },
        "other"
      );
      n += got.length;
    }
    if (n) sent.set(userId, n);
  }
  return sent;
}
