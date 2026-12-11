import { asc, eq, inArray } from "drizzle-orm";
import {
  baselines,
  companies,
  crewRoster,
  dailyReports,
  deliveries,
  drawingSheets,
  manpowerNeeds,
  payApps,
  projects,
  sovLines,
  tasks,
  wfApps,
  wfItems,
} from "../../../drizzle/schema";
import {
  addDays,
  AGENTS,
  fmtDay,
  previousWeekday,
  type AgentFinding,
  type AgentKey,
  type AgentSeverity,
} from "../../../shared/agents";
import { mondayOf } from "../../../shared/manpower";
import type { Db } from "../../db";
import { CHAIN_WINDOW_DAYS, evaluateChain } from "./chain";
import { FIELD_ACTIVE_DAYS } from "./crew";
import { IN_TRANSIT_DAYS } from "./delivery";
import { APPROVAL_DAYS, RELEASE_WINDOW_DAYS } from "./drawings";
import { costPerDayAsOf, loadDayCosts, rankFinding } from "./enrich";
import { PAY_APP_DUE_DAY, PAY_APP_FROM_DAY } from "./financial";
import { CHASED_APPS } from "./logs";

/**
 * Replays the agents over a job's history, one working day at a time, to show what they would have flagged and when.
 * Read-only. The database keeps today's state, so each day's state is rebuilt from the dates on the records:
 * a task is open until its actual finish, a load is on site from its received date, a sheet is out for approval from
 * its sent date until its returned date, a log item is open from creation until it closed. Rules whose inputs leave
 * no dated trail (percent complete on a given day, time entry states, readiness gates) are not replayed.
 */

export type ReplayEpisode = {
  agent: AgentKey;
  rule: string;
  subject: string;
  severity: AgentSeverity;
  title: string;
  /** First and last working day it was flagged. */
  firstDay: string;
  lastDay: string;
  /** The day the condition cleared (the load arrived, the sheet came back), or null if it never did. */
  clearedDay: string | null;
  /** For warnings about something ahead: the day it would bite (the planned start). */
  impactDay: string | null;
  /** Working days from first flag to `impactDay`, when there is one. */
  leadDays: number | null;
  /** What actually happened, in words. */
  outcome: string;
  score: number;
  dollarsAtRisk: number | null;
  ownerName: string | null;
};

export type ReplayRule = {
  agent: AgentKey;
  agentName: string;
  rule: string;
  label: string;
  episodes: number;
  /** Median working days an episode stayed flagged. */
  medianDaysFlagged: number | null;
  /** Forward-looking rules: median working days of warning before the planned start. */
  medianLeadDays: number | null;
};

export type ReplayResult = {
  job: { id: number; code: string | null; name: string; state: string };
  from: string;
  to: string;
  workdays: number;
  baseline: string | null;
  rules: ReplayRule[];
  /** Sequences that started after their planned start, and whether the agents saw it coming. */
  sequences: {
    taskId: number;
    name: string;
    plannedStart: string;
    actualStart: string | null;
    daysLate: number | null;
    flaggedFrom: string | null;
    leadDays: number | null;
  }[];
  backtest: {
    lateStarts: number;
    caught: number;
    missed: number;
    falseAlarms: number;
    medianLeadDays: number | null;
  };
  episodes: ReplayEpisode[];
  notes: string[];
};

const RULE_LABELS: Record<string, string> = {
  "schedule:overdue": "Task past its planned finish",
  "delivery:late": "Load past its need date",
  "delivery:in_transit": "Load shipped, not received",
  "delivery:short": "Short or damaged load with no delivery issue",
  "drawings:approval": "Sheet out for approval too long",
  "drawings:unreleased": "Sequence close with sheets not released",
  "logs:overdue": "RFI, submittal or log item past due",
  "crew:daily_report": "Daily report missing",
  "financial:pay_app": "No pay application this month",
  "chain:sequence": "Linked risk: drawings, loads and crew",
};
const FORWARD = new Set(["drawings:unreleased", "chain:sequence"]);

const isWeekday = (day: string) =>
  ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
const dayOf = (t: Date | null | undefined) =>
  t ? t.toISOString().slice(0, 10) : null;
const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );
function workdaysBetween(a: string, b: string) {
  let n = 0;
  for (let d = a; d < b; d = addDays(d, 1)) if (isWeekday(d)) n++;
  return n;
}
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** A report entered this long after its day was imported, not entered late. */
export const IMPORTED_AFTER_DAYS = 30;

/** The most days the replay walks, about two and a half years of working days. */
export const REPLAY_MAX_WORKDAYS = 650;

type Found = AgentFinding & { agent: AgentKey; impactDay?: string | null };

export async function replayJob(
  d: Db,
  projectId: number,
  opts: { today: string }
): Promise<ReplayResult> {
  const [job] = await d
    .select({
      id: projects.id,
      code: projects.code,
      name: projects.name,
      state: projects.state,
      managerId: projects.managerId,
      activeBaselineId: projects.activeBaselineId,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!job) throw new Error("Job not found");
  const jobCode = job.code ?? job.name;

  const [
    taskRows,
    baselineRows,
    loadRows,
    sheetRows,
    itemRows,
    reportRows,
    appRows,
    sov,
    needs,
    roster,
  ] = await Promise.all([
    d
      .select({
        id: tasks.id,
        name: tasks.name,
        kind: tasks.kind,
        isSummary: tasks.isSummary,
        status: tasks.status,
        startDate: tasks.startDate,
        finishDate: tasks.finishDate,
        actualStart: tasks.actualStart,
        actualFinish: tasks.actualFinish,
        isCritical: tasks.isCritical,
        totalFloat: tasks.totalFloat,
        datesTbd: tasks.datesTbd,
      })
      .from(tasks)
      .where(eq(tasks.projectId, projectId)),
    d
      .select()
      .from(baselines)
      .where(eq(baselines.projectId, projectId))
      .orderBy(asc(baselines.createdAt)),
    d
      .select({
        id: deliveries.id,
        seq: deliveries.sequenceTaskId,
        loadNumber: deliveries.loadNumber,
        needDate: deliveries.needDate,
        promisedDate: deliveries.promisedDate,
        shippedDate: deliveries.shippedDate,
        receivedDate: deliveries.receivedDate,
        status: deliveries.status,
        createdAt: deliveries.createdAt,
        fabricator: companies.name,
      })
      .from(deliveries)
      .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
      .where(eq(deliveries.projectId, projectId)),
    d
      .select({
        id: drawingSheets.id,
        seq: drawingSheets.sequenceTaskId,
        sheetNumber: drawingSheets.sheetNumber,
        status: drawingSheets.status,
        ballInCourt: drawingSheets.ballInCourt,
        sentDate: drawingSheets.sentDate,
        returnedDate: drawingSheets.returnedDate,
      })
      .from(drawingSheets)
      .where(eq(drawingSheets.projectId, projectId)),
    d
      .select({
        id: wfItems.id,
        number: wfItems.number,
        title: wfItems.title,
        dueDate: wfItems.dueDate,
        createdAt: wfItems.createdAt,
        closedAt: wfItems.closedAt,
        linkedDeliveryId: wfItems.linkedDeliveryId,
        appKey: wfApps.key,
        prefix: wfApps.numberPrefix,
      })
      .from(wfItems)
      .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
      .where(eq(wfItems.projectId, projectId)),
    d
      .select({
        reportDate: dailyReports.reportDate,
        createdAt: dailyReports.createdAt,
      })
      .from(dailyReports)
      .where(eq(dailyReports.projectId, projectId)),
    d
      .select({
        periodTo: payApps.periodTo,
        createdAt: payApps.createdAt,
      })
      .from(payApps)
      .where(eq(payApps.projectId, projectId)),
    d
      .select({ id: sovLines.id })
      .from(sovLines)
      .where(eq(sovLines.projectId, projectId))
      .limit(1),
    d
      .select({ day: manpowerNeeds.day, headcount: manpowerNeeds.headcount })
      .from(manpowerNeeds)
      .where(eq(manpowerNeeds.projectId, projectId)),
    d
      .select({ weekStart: crewRoster.weekStart, userId: crewRoster.userId })
      .from(crewRoster)
      .where(eq(crewRoster.projectId, projectId)),
  ]);

  // The plan to measure against: the active baseline, else the first one saved, else today's dates.
  const baseline =
    baselineRows.find(b => b.id === job.activeBaselineId) ??
    baselineRows[0] ??
    null;
  const planned = new Map(
    (baseline?.taskData ?? []).map(t => [
      t.taskId,
      { start: t.startDate, finish: t.finishDate },
    ])
  );
  const plan = (t: (typeof taskRows)[number]) => ({
    start: planned.get(t.id)?.start ?? t.startDate,
    finish: planned.get(t.id)?.finish ?? t.finishDate,
  });
  const work = taskRows.filter(t => !t.isSummary && !t.datesTbd);
  const seqs = work.filter(t => t.kind === "sequence" && plan(t).start);

  // The window: from the earliest planned or actual date to the last thing that happened, never past today.
  const dates = [
    ...work.flatMap(t => [plan(t).start, t.actualStart]),
    ...loadRows.map(l => l.needDate),
    ...sheetRows.map(s => s.sentDate),
    ...reportRows.map(r => r.reportDate),
  ].filter((x): x is string => !!x);
  const ends = [
    ...work.flatMap(t => [t.actualFinish, plan(t).finish]),
    ...loadRows.map(l => l.receivedDate),
    ...reportRows.map(r => r.reportDate),
  ].filter((x): x is string => !!x);
  if (!dates.length)
    throw new Error(
      "This job has no dated history yet: no schedule, loads, sheets or daily reports."
    );
  let from = dates.sort()[0];
  if (from > opts.today)
    throw new Error(
      "Nothing has happened on this job yet: its first date is after today."
    );
  let to = ends.sort().at(-1) ?? opts.today;
  if (to > opts.today) to = opts.today;
  if (to < from) to = from;
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1))
    if (isWeekday(day)) days.push(day);
  if (days.length > REPLAY_MAX_WORKDAYS) {
    days.splice(0, days.length - REPLAY_MAX_WORKDAYS);
    from = days[0];
  }

  const dayCosts =
    (await loadDayCosts(d, [projectId], from, addDays(to, 1))).get(projectId) ??
    [];
  const taskInfo = new Map(
    work.map(t => [
      t.id,
      {
        totalFloat: t.totalFloat,
        isCritical: t.isCritical,
        startDate: plan(t).start,
      },
    ])
  );
  const pm = job.managerId ? { id: job.managerId, name: "the PM" } : null;
  // When each report was entered. A report entered more than a month after its day was imported, not late: it
  // counts as entered on its own day.
  const entered = (r: (typeof reportRows)[number]) => {
    const c = dayOf(r.createdAt)!;
    return c > addDays(r.reportDate, IMPORTED_AFTER_DAYS) ? r.reportDate : c;
  };
  const reportCreated = new Map<string, string>();
  for (const r of reportRows) {
    const c = entered(r);
    const had = reportCreated.get(r.reportDate);
    if (!had || c < had) reportCreated.set(r.reportDate, c);
  }
  const rosterByWeek = new Map<string, number>();
  for (const r of roster)
    rosterByWeek.set(r.weekStart, (rosterByWeek.get(r.weekStart) ?? 0) + 1);
  const needOn = new Map(needs.map(n => [n.day, n.headcount]));
  const chased = new Set<string>(CHASED_APPS);

  /**
   * A sheet's status on `day`, from its dates. Released is known only for a sheet released now: from its returned
   * date, or from the start when it has none. Before that it was in review from its sent date, else in detailing.
   */
  const sheetAsOf = (s: (typeof sheetRows)[number], day: string) => {
    if (s.status === "REL" && (!s.returnedDate || s.returnedDate <= day))
      return "REL";
    if (s.sentDate && s.sentDate <= day) return "REV";
    return "DET";
  };
  /** Out for approval on `day`: sent, and not back yet. A sheet with no return after its last send is out while it is in review now. */
  const outOnDay = (s: (typeof sheetRows)[number], day: string) => {
    if (!s.sentDate || s.sentDate > day) return false;
    if (s.returnedDate && s.returnedDate >= s.sentDate)
      return s.returnedDate > day;
    return s.status === "REV";
  };

  const findingsOn = (day: string): Found[] => {
    const out: Found[] = [];
    // Schedule: tasks past their planned finish and not finished.
    for (const t of work) {
      const p = plan(t);
      if (!p.finish || p.finish >= day) continue;
      if (t.actualFinish ? t.actualFinish < day : t.status === "done") continue;
      const late = daysBetween(p.finish, day);
      out.push({
        agent: "schedule",
        rule: "overdue",
        subject: `t${t.id}`,
        projectId,
        severity: t.isCritical || late > 5 ? "high" : "medium",
        title: `${t.name} past its ${fmtDay(p.finish)} finish`,
        why: "",
        taskIds: [t.id],
        delayDays: t.isCritical ? late : null,
      });
    }
    // Deliveries.
    for (const l of loadRows) {
      const onSite = l.receivedDate != null && l.receivedDate <= day;
      const shipped = l.shippedDate != null && l.shippedDate <= day;
      const taskIds = l.seq ? [l.seq] : [];
      const owner = { name: l.fabricator ?? "Fabricator" };
      if (!onSite && l.needDate && l.needDate < day)
        out.push({
          agent: "delivery",
          rule: "late",
          subject: `d${l.id}`,
          projectId,
          severity: "high",
          title: `Load ${l.loadNumber} past its ${fmtDay(l.needDate)} need date`,
          why: "",
          taskIds,
          owner,
          delayDays: daysBetween(l.needDate, day),
        });
      else if (
        !onSite &&
        shipped &&
        l.shippedDate! <= addDays(day, -IN_TRANSIT_DAYS)
      )
        out.push({
          agent: "delivery",
          rule: "in_transit",
          subject: `d${l.id}`,
          projectId,
          severity: "medium",
          title: `Load ${l.loadNumber} shipped ${fmtDay(l.shippedDate)}, not received`,
          why: "",
          taskIds,
          owner,
        });
      if (
        onSite &&
        ["received_short", "damaged"].includes(l.status) &&
        !itemRows.some(
          i => i.linkedDeliveryId === l.id && dayOf(i.createdAt)! <= day
        )
      )
        out.push({
          agent: "delivery",
          rule: "short",
          subject: `d${l.id}`,
          projectId,
          severity: "high",
          title: `Load ${l.loadNumber} received ${l.status === "damaged" ? "damaged" : "short"}, no delivery issue`,
          why: "",
          taskIds,
        });
    }
    // Drawings: out for approval too long, per sheet.
    for (const s of sheetRows)
      if (outOnDay(s, day) && s.sentDate! <= addDays(day, -APPROVAL_DAYS))
        out.push({
          agent: "drawings",
          rule: "approval",
          subject: `s${s.id}`,
          projectId,
          severity: "medium",
          title: `${s.sheetNumber} in review since ${fmtDay(s.sentDate)}`,
          why: "",
          taskIds: s.seq ? [s.seq] : [],
          owner: s.ballInCourt ? { name: s.ballInCourt } : undefined,
        });
    // Drawings: sequences close with sheets not released; and the linked risk.
    for (const t of seqs) {
      const start = plan(t).start!;
      const started = t.actualStart != null && t.actualStart <= day;
      if (started || start < day) continue;
      const own = sheetRows.filter(s => s.seq === t.id);
      if (start <= addDays(day, RELEASE_WINDOW_DAYS)) {
        const open = own.filter(s => sheetAsOf(s, day) !== "REL");
        if (open.length)
          out.push({
            agent: "drawings",
            rule: "unreleased",
            subject: `t${t.id}`,
            projectId,
            severity: daysBetween(day, start) <= 7 ? "high" : "medium",
            title: `${t.name}: ${open.length} of ${own.length} sheets not released`,
            why: "",
            taskIds: [t.id],
            impactDay: start,
          });
      }
      if (start <= addDays(day, CHAIN_WINDOW_DAYS)) {
        const f = evaluateChain({
          today: day,
          seq: { id: t.id, projectId, name: t.name, startDate: start },
          managerId: job.managerId,
          jobCode,
          sheets: own.map(s => ({
            sheetNumber: s.sheetNumber,
            status: sheetAsOf(s, day),
            ballInCourt: s.ballInCourt,
            sentDate: s.sentDate && s.sentDate <= day ? s.sentDate : null,
          })),
          loads: loadRows
            .filter(l => l.seq === t.id)
            .map(l => ({
              loadNumber: l.loadNumber,
              needDate: l.needDate,
              promisedDate: l.promisedDate,
              shippedDate:
                l.shippedDate && l.shippedDate <= day ? l.shippedDate : null,
              receivedDate:
                l.receivedDate && l.receivedDate <= day ? l.receivedDate : null,
              fabricator: l.fabricator,
            })),
          crew: {
            needed: needOn.get(start) ?? null,
            rostered: rosterByWeek.get(mondayOf(start)) ?? 0,
          },
        });
        if (f) out.push({ ...f, agent: "chain", impactDay: start });
      }
    }
    // Log items past due.
    for (const i of itemRows) {
      if (!chased.has(i.appKey) || !i.dueDate) continue;
      if (dayOf(i.createdAt)! > day) continue;
      if (i.closedAt && dayOf(i.closedAt)! <= day) continue;
      if (i.dueDate >= day) continue;
      out.push({
        agent: "logs",
        rule: "overdue",
        subject: `w${i.id}`,
        projectId,
        severity: "high",
        title: `${i.prefix}-${String(i.number).padStart(3, "0")} past due: ${i.title}`,
        why: "",
      });
    }
    // Daily report missing for the last working day, on a job with reports in the two weeks before it.
    const last = previousWeekday(day);
    const recent = reportRows.some(
      r =>
        r.reportDate >= addDays(last, -FIELD_ACTIVE_DAYS) &&
        r.reportDate < last &&
        entered(r) <= day
    );
    const has = reportCreated.get(last);
    if (recent && !(has && has <= day))
      out.push({
        agent: "crew",
        rule: "daily_report",
        subject: `p${projectId}:${last}`,
        projectId,
        severity: "medium",
        title: `No daily report for ${fmtDay(last)}`,
        why: "",
      });
    // Pay application: from the 20th, none for this month yet.
    if (sov.length && Number(day.slice(8, 10)) >= PAY_APP_FROM_DAY) {
      const monthStart = `${day.slice(0, 8)}01`;
      if (
        !appRows.some(
          a => a.periodTo >= monthStart && dayOf(a.createdAt)! <= day
        )
      )
        out.push({
          agent: "financial",
          rule: "pay_app",
          subject: `p${projectId}:${day.slice(0, 7)}`,
          projectId,
          severity:
            Number(day.slice(8, 10)) >= PAY_APP_DUE_DAY ? "high" : "medium",
          title: `No pay application for ${day.slice(0, 7)}`,
          why: "",
        });
    }
    return out;
  };

  // Walk the days, opening an episode the first day a finding shows and closing it the first day it does not.
  const open = new Map<
    string,
    {
      f: Found;
      first: string;
      last: string;
      score: number;
      dollars: number | null;
      owner: string | null;
    }
  >();
  const done: ReplayEpisode[] = [];
  const close = (
    k: string,
    e: NonNullable<ReturnType<typeof open.get>>,
    cleared: string | null
  ) => {
    done.push(toEpisode(e, cleared));
    open.delete(k);
  };
  const toEpisode = (
    e: NonNullable<ReturnType<typeof open.get>>,
    cleared: string | null
  ): ReplayEpisode => {
    const impact = e.f.impactDay ?? null;
    return {
      agent: e.f.agent,
      rule: e.f.rule,
      subject: e.f.subject,
      severity: e.f.severity,
      title: e.f.title,
      firstDay: e.first,
      lastDay: e.last,
      clearedDay: cleared,
      impactDay: impact,
      leadDays: impact ? workdaysBetween(e.first, impact) : null,
      outcome: outcomeOf(e.f, cleared),
      score: e.score,
      dollarsAtRisk: e.dollars,
      ownerName: e.owner,
    };
  };
  const taskById = new Map(taskRows.map(t => [t.id, t]));
  const outcomeOf = (f: Found, cleared: string | null): string => {
    const id = Number(f.subject.slice(1));
    if (f.agent === "chain" || f.rule === "unreleased") {
      const t = taskById.get(id);
      const start = t ? plan(t).start : null;
      if (!t?.actualStart) return "Not started yet.";
      const late = start ? daysBetween(start, t.actualStart) : 0;
      return late > 0
        ? `Started ${fmtDay(t.actualStart)}, ${late} ${late === 1 ? "day" : "days"} after plan.`
        : `Started on time, ${fmtDay(t.actualStart)}.`;
    }
    if (f.rule === "overdue" && f.agent === "schedule") {
      const t = taskById.get(id);
      return t?.actualFinish
        ? `Finished ${fmtDay(t.actualFinish)}.`
        : "Still open.";
    }
    if (f.agent === "delivery") {
      const l = loadRows.find(x => x.id === id);
      if (f.rule === "short") {
        const i = itemRows.find(x => x.linkedDeliveryId === id);
        return i
          ? `Delivery issue opened ${fmtDay(dayOf(i.createdAt))}.`
          : "No delivery issue was ever opened.";
      }
      return l?.receivedDate
        ? `Received ${fmtDay(l.receivedDate)}.`
        : "Never marked received.";
    }
    if (f.agent === "drawings") {
      const s = sheetRows.find(x => x.id === id);
      return s?.returnedDate
        ? `Returned ${fmtDay(s.returnedDate)}.`
        : "Not returned yet.";
    }
    if (f.agent === "logs") {
      const i = itemRows.find(x => x.id === id);
      return i?.closedAt
        ? `Closed ${fmtDay(dayOf(i.closedAt))}.`
        : "Still open.";
    }
    if (f.rule === "daily_report") {
      const day = f.subject.split(":")[1];
      const c = reportCreated.get(day);
      return c ? `Entered ${fmtDay(c)}.` : "Never entered.";
    }
    return cleared ? `Cleared ${fmtDay(cleared)}.` : "Still open.";
  };

  for (const day of days) {
    const seen = new Set<string>();
    const cost = costPerDayAsOf(dayCosts, day);
    for (const f of findingsOn(day)) {
      const k = `${f.agent}:${f.rule}:${f.subject}`;
      seen.add(k);
      const ranked = rankFinding(f.agent, f, {
        today: day,
        tasks: taskInfo,
        costPerDay: new Map(cost != null ? [[projectId, cost]] : []),
        pm: new Map([[projectId, pm]]),
        userNames: new Map(),
        chainSeqs: new Set(),
      });
      const e = open.get(k);
      if (e) {
        e.last = day;
        e.f = { ...f, impactDay: f.impactDay ?? e.f.impactDay };
        e.score = Math.max(e.score, ranked.score);
        e.dollars =
          ranked.dollarsAtRisk != null
            ? Math.max(e.dollars ?? 0, ranked.dollarsAtRisk)
            : e.dollars;
      } else
        open.set(k, {
          f,
          first: day,
          last: day,
          score: ranked.score,
          dollars: ranked.dollarsAtRisk,
          owner: ranked.ownerName,
        });
    }
    for (const [k, e] of open) if (!seen.has(k)) close(k, e, day);
  }
  for (const [k, e] of open) close(k, e, null);
  done.sort(
    (a, b) => a.firstDay.localeCompare(b.firstDay) || b.score - a.score
  );

  // Per-rule summary.
  const groups = new Map<string, ReplayEpisode[]>();
  for (const e of done)
    groups.set(`${e.agent}:${e.rule}`, [
      ...(groups.get(`${e.agent}:${e.rule}`) ?? []),
      e,
    ]);
  const rules: ReplayRule[] = Object.keys(RULE_LABELS).map(k => {
    const [agent, rule] = k.split(":") as [AgentKey, string];
    const eps = groups.get(k) ?? [];
    return {
      agent,
      agentName: AGENTS[agent].name,
      rule,
      label: RULE_LABELS[k],
      episodes: eps.length,
      medianDaysFlagged: median(
        eps.map(e => workdaysBetween(e.firstDay, e.lastDay) + 1)
      ),
      medianLeadDays: FORWARD.has(k)
        ? median(eps.filter(e => e.leadDays != null).map(e => e.leadDays!))
        : null,
    };
  });

  // Backtest: did the forward warnings come before the sequences that started late, and only before those?
  const warned = new Map<number, string>();
  for (const e of done)
    if (e.agent === "chain" || e.rule === "unreleased") {
      const id = Number(e.subject.slice(1));
      const had = warned.get(id);
      if (!had || e.firstDay < had) warned.set(id, e.firstDay);
    }
  const sequences = seqs
    .map(t => {
      const start = plan(t).start!;
      const late = t.actualStart ? daysBetween(start, t.actualStart) : null;
      const flagged = warned.get(t.id) ?? null;
      return {
        taskId: t.id,
        name: t.name,
        plannedStart: start,
        actualStart: t.actualStart,
        daysLate: late,
        flaggedFrom: flagged,
        leadDays: flagged ? workdaysBetween(flagged, start) : null,
      };
    })
    .sort((a, b) => a.plannedStart.localeCompare(b.plannedStart));
  const inWindow = sequences.filter(
    s => s.plannedStart >= from && s.actualStart != null
  );
  const lateOnes = inWindow.filter(s => (s.daysLate ?? 0) > 0);
  const caught = lateOnes.filter(s => s.flaggedFrom != null);
  const notes = [
    baseline
      ? `Planned dates come from the baseline "${baseline.name}".`
      : "No baseline is saved, so planned dates are today's schedule dates. Late work that was rescheduled will not show as late.",
    "A sheet counts as released from its returned date. A sheet sent for approval more than once shows only its last cycle.",
    "Need and promise dates are taken as known all along: the app does not keep when a promise date changed.",
    `A daily report entered more than ${IMPORTED_AFTER_DAYS} days after its day counts as imported, not late.`,
    "Not replayed, because the app keeps no dated history for them: percent complete on past days, time entry states, readiness gates, forecast finish and budget.",
  ];
  return {
    job: { id: job.id, code: job.code, name: job.name, state: job.state },
    from,
    to,
    workdays: days.length,
    baseline: baseline?.name ?? null,
    rules,
    sequences,
    backtest: {
      lateStarts: lateOnes.length,
      caught: caught.length,
      missed: lateOnes.length - caught.length,
      falseAlarms: inWindow.filter(
        s => (s.daysLate ?? 0) <= 0 && s.flaggedFrom != null
      ).length,
      medianLeadDays: median(
        caught.filter(s => s.leadDays != null).map(s => s.leadDays!)
      ),
    },
    episodes: done.slice(0, 500),
    notes,
  };
}

/** Jobs to pick from: closed jobs and the ones furthest along first. */
export async function replayableJobs(d: Db) {
  const rows = await d
    .select({
      id: projects.id,
      code: projects.code,
      name: projects.name,
      state: projects.state,
      percentComplete: projects.percentComplete,
    })
    .from(projects)
    .where(inArray(projects.state, ["active", "completed", "on_hold"]));
  return rows.sort(
    (a, b) =>
      Number(b.state !== "active") - Number(a.state !== "active") ||
      (b.percentComplete ?? 0) - (a.percentComplete ?? 0)
  );
}
