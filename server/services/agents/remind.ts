import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { agentItems, projects, users } from "../../../drizzle/schema";
import type { User } from "../../../drizzle/schema";
import { addDays, fmtDay } from "../../../shared/agents";
import { getSetting } from "../../bootstrap";
import type { Db } from "../../db";
import { loadSecurity } from "../../security/guard";
import { notifyUsers } from "../events";
import { access } from "./actions";
import { logEvents } from "./index";

type Row = typeof agentItems.$inferSelect;

/** One person gets at most this many separate reminders from a run; past it, one summary line instead. */
export const MAX_REMINDERS_PER_PERSON = 5;
/** Company setting: false stops reminders about proposals nobody has answered. */
export const REMIND_OPEN = "agents_remind_open";
/** Company setting: days between repeat reminders to administrators once a proposal is past due. 0 is off. */
export const REMIND_ADMIN_DAYS = "agents_remind_admin_days";

/** A proposal raised less than this long ago is not reminded: its owner was just told it exists. */
export const REMIND_AFTER_HOURS = 12;

/** 1 the day before need-by (and on the day), 2 once it has passed, 0 when no reminder is due yet. */
export function stageDue(needBy: string, today: string): 0 | 1 | 2 {
  if (needBy < today) return 2;
  if (needBy <= addDays(today, 1)) return 1;
  return 0;
}

/**
 * Reminds people about proposals still waiting: once the day before the need-by day, to whoever answers for it, and
 * once when that day has passed, to them and the job's PM. Each stage is sent once per proposal. Snoozed cards are
 * left alone, and so is a proposal raised in the last `REMIND_AFTER_HOURS`. Administrators can be reminded again every few days about past-due proposals (off unless set).
 * Returns the notifications sent per user id.
 */
export async function remindOpen(
  d: Db,
  today: string,
  now = new Date()
): Promise<Map<number, number>> {
  const sent = new Map<number, number>();
  if (!(await getSetting<boolean>(REMIND_OPEN, true))) return sent;
  const adminDays = Number(await getSetting<number>(REMIND_ADMIN_DAYS, 0)) || 0;
  const rows = (await d
    .select()
    .from(agentItems)
    .where(
      and(
        inArray(agentItems.status, ["open", "failed"]),
        isNotNull(agentItems.action),
        sql`JSON_TYPE(${agentItems.action}) <> 'NULL'`,
        isNotNull(agentItems.needBy),
        lte(agentItems.needBy, addDays(today, 1)),
        or(isNull(agentItems.snoozedUntil), lte(agentItems.snoozedUntil, today))
      )
    )) as Row[];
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

  type Due = { row: Row; stage: 1 | 2 | 3 };
  const forPerson = new Map<number, Due[]>();
  const add = (id: number | null | undefined, due: Due) => {
    if (id == null || !people.has(id)) return false;
    const list = forPerson.get(id) ?? [];
    if (!list.some(x => x.row.id === due.row.id)) list.push(due);
    forPerson.set(id, list);
    return true;
  };
  const staged: Due[] = [];
  for (const row of rows) {
    const stage = stageDue(row.needBy!, today);
    const manager = row.projectId != null ? managers.get(row.projectId) : null;
    const owner = row.assignedUserId ?? row.ownerUserId ?? manager;
    const fresh =
      now.getTime() - row.firstSeenAt.getTime() <
      REMIND_AFTER_HOURS * 3_600_000;
    if (stage > row.remindStage && !fresh) {
      const due: Due = { row, stage: stage as 1 | 2 };
      let any = add(owner, due);
      if (stage === 2) any = add(manager, due) || any;
      if (!any) for (const id of admins) add(id, due);
      staged.push(due);
    } else if (
      adminDays > 0 &&
      row.remindStage >= 2 &&
      row.remindedAt &&
      now.getTime() - row.remindedAt.getTime() >= adminDays * 86_400_000
    ) {
      const due: Due = { row, stage: 3 };
      for (const id of admins) add(id, due);
      staged.push(due);
    }
  }
  if (!staged.length) return sent;

  for (const [userId, list] of forPerson) {
    const s = await loadSecurity(people.get(userId)!);
    const visible = list
      .filter(x => access(s, x.row).see)
      .sort((a, b) => b.row.score - a.row.score);
    if (!visible.length) continue;
    const one = visible.slice(0, MAX_REMINDERS_PER_PERSON);
    let n = 0;
    for (const { row, stage } of one) {
      const got = await notifyUsers(
        [userId],
        {
          title: (stage === 1
            ? `Decision needed by ${fmtDay(row.needBy)}: ${row.title}`
            : `Past due since ${fmtDay(row.needBy)}: ${row.title}`
          ).slice(0, 255),
          body: row.detail ?? row.why.slice(0, 500),
          link: "/approvals?tab=agents",
        },
        "approval"
      );
      n += got.length;
    }
    const rest = visible.length - one.length;
    if (rest > 0) {
      const got = await notifyUsers(
        [userId],
        {
          title: `${rest} more ${rest === 1 ? "proposal is" : "proposals are"} waiting on a decision`,
          body: "Open Approvals to see every agent proposal that is due.",
          link: "/approvals?tab=agents",
        },
        "approval"
      );
      n += got.length;
    }
    if (n) sent.set(userId, n);
  }

  // Marked as reminded whether or not anyone's settings let it through: a stage is offered once.
  for (const stage of [1, 2] as const) {
    const ids = staged.filter(x => x.stage === stage).map(x => x.row.id);
    if (ids.length)
      await d
        .update(agentItems)
        .set({ remindStage: stage, remindedAt: now })
        .where(inArray(agentItems.id, ids));
  }
  const repeat = staged.filter(x => x.stage === 3).map(x => x.row.id);
  if (repeat.length)
    await d
      .update(agentItems)
      .set({ remindedAt: now })
      .where(inArray(agentItems.id, repeat));
  await logEvents(
    d,
    staged.map(x => ({
      itemId: x.row.id,
      agent: x.row.agent,
      rule: x.row.rule,
      event: "reminded" as const,
      score: x.row.score,
    }))
  );
  return sent;
}
