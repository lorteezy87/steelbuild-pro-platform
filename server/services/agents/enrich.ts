import { THRESHOLDS } from "../../../shared/agentRules";
import { and, gte, inArray, lt } from "drizzle-orm";
import {
  dailyReportCrew,
  dailyReportEquipment,
  dailyReports,
  jobRoles,
  tasks,
  timeCodes,
  users,
} from "../../../drizzle/schema";
import {
  addDays,
  scoreFinding,
  type AgentFinding,
  type AgentKey,
  type ScoredFinding,
} from "../../../shared/agents";
import { resolveRate } from "../laborRates";
import type { Db } from "../../db";
import type { AgentContext } from "./types";

/** Cost per day looks back this far for daily reports. */
export const COST_LOOKBACK_DAYS = THRESHOLDS.COST_LOOKBACK_DAYS.def;

export type DayCost = { day: string; labor: number; equipment: number };

/**
 * A job's field cost per working day: labor (crew hours on the daily reports at the person's rate, then the craft's,
 * then the profile role's; overtime at the overtime time code's multiplier) plus equipment cost on the same reports,
 * averaged over the days that have a report. Null when no report in the window has a priced line.
 */
export function averageDayCost(days: DayCost[]): number | null {
  const priced = days.filter(d => d.labor + d.equipment > 0);
  if (!priced.length) return null;
  return (
    Math.round(
      priced.reduce((s, d) => s + d.labor + d.equipment, 0) / priced.length
    ) || null
  );
}

/** Field cost per day for each job, from daily reports in the `COST_LOOKBACK_DAYS` before `today`. */
export async function jobCostPerDay(
  d: Db,
  jobIds: number[],
  today: string,
  lookbackDays: number = COST_LOOKBACK_DAYS
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const byJob = await loadDayCosts(
    d,
    jobIds,
    addDays(today, -lookbackDays),
    today
  );
  for (const [job, days] of byJob) {
    const avg = averageDayCost(days);
    if (avg != null) out.set(job, avg);
  }
  return out;
}

/** The average over the `COST_LOOKBACK_DAYS` before `day`, from one job's day costs (the replay's cost per day). */
export function costPerDayAsOf(days: DayCost[], day: string): number | null {
  const from = addDays(day, -COST_LOOKBACK_DAYS);
  return averageDayCost(days.filter(x => x.day >= from && x.day < day));
}

/** Field cost of each report day, per job, for report days from `from` up to (not including) `to`. */
export async function loadDayCosts(
  d: Db,
  jobIds: number[],
  from: string,
  to: string
): Promise<Map<number, DayCost[]>> {
  const result = new Map<number, DayCost[]>();
  if (!jobIds.length) return result;
  const reports = await d
    .select({
      id: dailyReports.id,
      projectId: dailyReports.projectId,
      day: dailyReports.reportDate,
    })
    .from(dailyReports)
    .where(
      and(
        inArray(dailyReports.projectId, jobIds),
        gte(dailyReports.reportDate, from),
        lt(dailyReports.reportDate, to)
      )
    );
  if (!reports.length) return result;
  const ids = reports.map(r => r.id);
  const [crew, equip, people, roles, codes] = await Promise.all([
    d
      .select()
      .from(dailyReportCrew)
      .where(inArray(dailyReportCrew.reportId, ids)),
    d
      .select({
        reportId: dailyReportEquipment.reportId,
        cost: dailyReportEquipment.cost,
      })
      .from(dailyReportEquipment)
      .where(inArray(dailyReportEquipment.reportId, ids)),
    d
      .select({
        id: users.id,
        costRate: users.costRate,
        billRate: users.billRate,
        jobRoleId: users.jobRoleId,
      })
      .from(users),
    d.select().from(jobRoles),
    d.select().from(timeCodes),
  ]);
  const st =
    codes.find(c => c.name.toLowerCase() === "regular")?.multiplier ?? 1;
  const ot =
    codes.find(c => c.name.toLowerCase().startsWith("overtime"))?.multiplier ??
    st;
  const person = new Map(people.map(p => [p.id, p]));
  const role = new Map(roles.map(r => [r.id, r]));
  const byReport = new Map<number, DayCost>();
  for (const r of reports)
    byReport.set(r.id, { day: r.day, labor: 0, equipment: 0 });
  for (const l of crew) {
    const p = l.userId != null ? person.get(l.userId) : undefined;
    const rate = resolveRate(
      p,
      l.jobRoleId ? role.get(l.jobRoleId) : undefined,
      p?.jobRoleId ? role.get(p.jobRoleId) : undefined
    );
    byReport.get(l.reportId)!.labor +=
      (l.stHours * st + l.otHours * ot) * rate.cost;
  }
  for (const e of equip) byReport.get(e.reportId)!.equipment += e.cost;
  const byJob = new Map<number, Map<string, DayCost>>();
  for (const r of reports) {
    const c = byReport.get(r.id)!;
    const days = byJob.get(r.projectId) ?? new Map<string, DayCost>();
    const prev = days.get(r.day) ?? { day: r.day, labor: 0, equipment: 0 };
    days.set(r.day, {
      day: r.day,
      labor: prev.labor + c.labor,
      equipment: prev.equipment + c.equipment,
    });
    byJob.set(r.projectId, days);
  }
  for (const [job, days] of byJob)
    result.set(
      job,
      Array.from(days.values()).sort((a, b) => a.day.localeCompare(b.day))
    );
  return result;
}

export type RankInput = {
  today: string;
  /** Tasks the findings hold up. */
  tasks: Map<
    number,
    { totalFloat: number | null; isCritical: boolean; startDate: string | null }
  >;
  costPerDay: Map<number, number>;
  /** The job's PM, the default owner. */
  pm: Map<number, { id: number; name: string } | null>;
  userNames: Map<number, string>;
  /** Sequences that have a linked risk this run: their other findings are its links. */
  chainSeqs: Set<number>;
};

/**
 * Turns a finding into a ranked one: least float and any critical task among the tasks it holds, who owns it, what a
 * day's delay costs, the dollars at risk and the score. Pure, so the replay ranks the same way the live run does.
 */
export function rankFinding(
  agent: AgentKey,
  f: AgentFinding,
  r: RankInput
): ScoredFinding {
  let floatDays: number | null = null;
  let critical = false;
  let firstStart: string | null = null;
  for (const id of f.taskIds ?? []) {
    const t = r.tasks.get(id);
    if (!t) continue;
    if (t.isCritical) critical = true;
    if (t.totalFloat != null)
      floatDays =
        floatDays == null ? t.totalFloat : Math.min(floatDays, t.totalFloat);
    if (t.startDate && (!firstStart || t.startDate < firstStart))
      firstStart = t.startDate;
  }
  const costPerDay =
    f.projectId != null ? (r.costPerDay.get(f.projectId) ?? null) : null;
  const dollarsAtRisk =
    f.dollars != null && f.dollars > 0
      ? Math.round(f.dollars)
      : costPerDay != null && f.delayDays != null && f.delayDays > 0
        ? Math.round(costPerDay * f.delayDays)
        : null;
  const pm = f.projectId != null ? (r.pm.get(f.projectId) ?? null) : null;
  const ownerUserId =
    f.owner === undefined ? (pm?.id ?? null) : (f.owner?.userId ?? null);
  const ownerName =
    f.owner === undefined
      ? (pm?.name ?? null)
      : f.owner?.name ||
        (ownerUserId != null ? (r.userNames.get(ownerUserId) ?? null) : null);
  // Due: the finding's own need-by; else two days before the first task it holds starts; else today.
  const needBy =
    f.needBy ??
    (firstStart
      ? addDays(firstStart, -2) < r.today
        ? r.today
        : addDays(firstStart, -2)
      : r.today);
  const { score, reasons } = scoreFinding({
    severity: f.severity,
    floatDays,
    critical,
    dollarsAtRisk,
  });
  const seq =
    agent === "chain"
      ? (f.taskIds?.[0] ?? null)
      : ((f.taskIds ?? []).find(id => r.chainSeqs.has(id)) ?? null);
  return {
    ...f,
    needBy,
    score,
    scoreWhy: reasons.join(", "),
    floatDays,
    critical,
    ownerUserId,
    ownerName,
    costPerDay,
    dollarsAtRisk,
    chainKey: seq != null ? `seq${seq}` : null,
  };
}

/** Ranks every agent's findings from one run together, so links to a linked risk are tagged with it. */
export async function rankAll(
  c: AgentContext,
  found: Map<AgentKey, AgentFinding[]>
): Promise<Map<AgentKey, ScoredFinding[]>> {
  const { d, today, jobs } = c;
  const all = Array.from(found.values()).flat();
  const taskIds = Array.from(new Set(all.flatMap(f => f.taskIds ?? [])));
  const ownerIds = all
    .map(f => f.owner?.userId)
    .filter((id): id is number => id != null);
  const pmIds = jobs.map(j => j.managerId).filter((id): id is number => !!id);
  const nameIds = Array.from(new Set([...ownerIds, ...pmIds]));
  const [taskRows, names, costPerDay] = await Promise.all([
    taskIds.length
      ? d
          .select({
            id: tasks.id,
            totalFloat: tasks.totalFloat,
            isCritical: tasks.isCritical,
            startDate: tasks.startDate,
          })
          .from(tasks)
          .where(inArray(tasks.id, taskIds))
      : Promise.resolve([]),
    nameIds.length
      ? d
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, nameIds))
      : Promise.resolve([]),
    jobCostPerDay(
      d,
      jobs.map(j => j.id),
      today,
      c.t.COST_LOOKBACK_DAYS
    ),
  ]);
  const userNames = new Map(names.map(u => [u.id, u.name ?? `User ${u.id}`]));
  const input: RankInput = {
    today,
    tasks: new Map(taskRows.map(t => [t.id, t])),
    costPerDay,
    pm: new Map(
      jobs.map(j => [
        j.id,
        j.managerId
          ? {
              id: j.managerId,
              name: userNames.get(j.managerId) ?? `User ${j.managerId}`,
            }
          : null,
      ])
    ),
    userNames,
    chainSeqs: new Set(
      (found.get("chain") ?? [])
        .map(f => f.taskIds?.[0])
        .filter((id): id is number => id != null)
    ),
  };
  const out = new Map<AgentKey, ScoredFinding[]>();
  for (const [agent, list] of found)
    out.set(
      agent,
      list.map(f => rankFinding(agent, f, input))
    );
  return out;
}
