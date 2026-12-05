import { and, eq, gt, inArray, lte } from "drizzle-orm";
import {
  dailyReportCrew,
  jobRoles,
  timeCodes,
  timeEntries,
  users,
} from "../../drizzle/schema";
import { db } from "../db";
import { resolveRate } from "./laborRates";

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Hours recorded as cost but priced at $0 (no rate found when posted). Invoiced lines are left alone. */
const UNPRICED_STATES = ["submitted", "approved"] as const;
const unpricedWhere = (projectId: number) =>
  and(
    eq(timeEntries.projectId, projectId),
    gt(timeEntries.hours, 0),
    lte(timeEntries.costAmount, 0.004),
    inArray(timeEntries.state, [...UNPRICED_STATES])
  );

export async function unpricedLabor(projectId: number) {
  const rows = await (
    await db()
  )
    .select({
      hours: timeEntries.hours,
      userId: timeEntries.userId,
      name: users.name,
    })
    .from(timeEntries)
    .leftJoin(users, eq(users.id, timeEntries.userId))
    .where(unpricedWhere(projectId));
  return {
    lines: rows.length,
    hours: round2(rows.reduce((s, r) => s + r.hours, 0)),
    people: [...new Set(rows.map(r => r.name ?? `User ${r.userId}`))],
  };
}

/**
 * Re-price $0 labor with today's rate rule (person → crew-line craft → profile role). Each changed line keeps a note
 * of who re-priced it and the old/new amount. Lines that still resolve to no rate are left at $0 and reported.
 */
export async function repriceUnpricedLabor(
  projectId: number,
  by: { id: number; name: string },
  today: string
) {
  const d = await db();
  return d.transaction(async tx => {
    const rows = await tx
      .select()
      .from(timeEntries)
      .where(unpricedWhere(projectId))
      .for("update");
    const codes = await tx.select().from(timeCodes);
    let repriced = 0,
      amount = 0;
    const stillUnpriced = new Set<string>();
    for (const e of rows) {
      const [u] = await tx
        .select()
        .from(users)
        .where(eq(users.id, e.userId))
        .limit(1);
      const role = async (id: number | null | undefined) =>
        id
          ? (
              await tx
                .select()
                .from(jobRoles)
                .where(eq(jobRoles.id, id))
                .limit(1)
            )[0]
          : null;
      let crewRoleId: number | null = null;
      if (e.source === "daily_report" && e.sourceId) {
        const lines = await tx
          .select()
          .from(dailyReportCrew)
          .where(
            and(
              eq(dailyReportCrew.reportId, e.sourceId),
              eq(dailyReportCrew.userId, e.userId)
            )
          );
        crewRoleId =
          (lines.find(l => l.taskId === e.taskId) ?? lines[0])?.jobRoleId ??
          null;
      }
      const rate = resolveRate(
        u,
        await role(crewRoleId),
        await role(u?.jobRoleId)
      );
      if (rate.costSource === "none") {
        stillUnpriced.add(u?.name ?? `User ${e.userId}`);
        continue;
      }
      const code = codes.find(c => c.id === e.timeCodeId);
      const mult = code?.multiplier ?? 1;
      const cost = round2(e.hours * rate.cost * mult);
      const bill =
        e.billAmount > 0 || code?.billable === false
          ? e.billAmount
          : round2(e.hours * rate.bill * mult);
      const note = `[Re-priced ${today} by ${by.name}: $0 → $${cost.toFixed(2)}]`;
      await tx
        .update(timeEntries)
        .set({
          costAmount: cost,
          billAmount: bill,
          notes: `${e.notes ? `${e.notes} ` : ""}${note}`.slice(0, 500),
        })
        .where(
          and(eq(timeEntries.id, e.id), lte(timeEntries.costAmount, 0.004))
        );
      repriced++;
      amount += cost;
    }
    return {
      repriced,
      amount: round2(amount),
      stillUnpriced: [...stillUnpriced],
    };
  });
}
