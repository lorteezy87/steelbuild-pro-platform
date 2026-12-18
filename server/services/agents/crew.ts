import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  crewRoster,
  dailyReportCrew,
  dailyReports,
  manpowerNeeds,
  manpowerOut,
  timeEntries,
  users,
} from "../../../drizzle/schema";
import {
  addDays,
  fmtDay,
  previousWeekday,
  type AgentFinding,
} from "../../../shared/agents";
import { manpowerByDay, mondayOf } from "../../../shared/manpower";
import { getSetting } from "../../bootstrap";
import { jobLabel, listNames, people, type AgentContext } from "./types";

/** A job counts as working in the field when it has had a daily report this many days back. */
export const FIELD_ACTIVE_DAYS = THRESHOLDS.FIELD_ACTIVE_DAYS.def;
/** Saved time older than this many days is a reminder to submit. */
export const UNSUBMITTED_DAYS = THRESHOLDS.UNSUBMITTED_DAYS.def;
/** Submitted time older than this many days is a reminder to approve. */
export const UNAPPROVED_DAYS = THRESHOLDS.UNAPPROVED_DAYS.def;
/** How far ahead to look for crew shortages. */
export const SHORTAGE_DAYS = THRESHOLDS.SHORTAGE_DAYS.def;

const weekday = (day: string) => {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return wd !== 0 && wd !== 6;
};
const dayName = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/**
 * Crew & manpower agent.
 * - daily_report: a job working in the field has no daily report for the last workday.
 * - no_hours: someone on a job's crew roster this week has workdays with no hours and is not marked out.
 * - unsubmitted: time saved but not submitted for a few days.
 * - unapproved: time submitted but not approved for a few days.
 * - short: the field crew pool is short of what the jobs need in the next week (company-wide).
 */
export async function crewAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const out: AgentFinding[] = [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const lastWorkday = previousWeekday(today);
  const managerOf = (projectId: number) =>
    byId.get(projectId)?.managerId ?? null;

  // Missing daily reports.
  const recent = await d
    .select({
      projectId: dailyReports.projectId,
      reportDate: dailyReports.reportDate,
      foremanId: dailyReports.foremanId,
      createdBy: dailyReports.createdBy,
    })
    .from(dailyReports)
    .where(
      and(
        inArray(dailyReports.projectId, jobIds),
        gte(
          dailyReports.reportDate,
          addDays(lastWorkday, -c.t.FIELD_ACTIVE_DAYS)
        ),
        lte(dailyReports.reportDate, lastWorkday)
      )
    );
  const reportsByJob = new Map<number, typeof recent>();
  for (const r of recent)
    reportsByJob.set(r.projectId, [
      ...(reportsByJob.get(r.projectId) ?? []),
      r,
    ]);
  for (const [projectId, rows] of reportsByJob) {
    if (rows.some(r => r.reportDate === lastWorkday)) continue;
    rows.sort((a, b) => b.reportDate.localeCompare(a.reportDate));
    const latest = rows[0];
    const foreman = latest.foremanId ?? latest.createdBy;
    const job = byId.get(projectId)!;
    out.push({
      rule: "daily_report",
      subject: `p${projectId}:${lastWorkday}`,
      projectId,
      severity: "medium",
      title: `No daily report for ${dayName(lastWorkday)}`,
      detail: `Last report ${fmtDay(latest.reportDate)}`,
      why:
        `${jobLabel(job)} has daily reports in the last ${c.t.FIELD_ACTIVE_DAYS} days, the latest on ${fmtDay(latest.reportDate)}, ` +
        `but none for ${fmtDay(lastWorkday)}. If the crew worked, the report is missing; hours, production and delays from that day are not recorded yet. ` +
        `If the job was down, enter a report saying so, so the record is complete.`,
      link: `/jobs/${projectId}/daily`,
      needBy: today,
      owner: foreman ? { userId: foreman, name: "" } : undefined,
      action: foreman
        ? {
            type: "notify",
            userIds: [foreman],
            title: `${job.code ?? job.name}: daily report missing for ${fmtDay(lastWorkday)}`,
            body: `There is no daily report for ${dayName(lastWorkday)}. Please enter it, or a short report if the job was down.`,
            link: `/jobs/${projectId}/daily`,
            label: "Remind the foreman",
          }
        : null,
      decidePriv: "dailyreport.approve",
    });
  }

  // Rostered crew with no hours this week.
  const week = mondayOf(lastWorkday);
  const workdays: string[] = [];
  for (let day = week; day <= lastWorkday; day = addDays(day, 1))
    if (weekday(day)) workdays.push(day);
  const roster = workdays.length
    ? await d
        .select({ userId: crewRoster.userId, projectId: crewRoster.projectId })
        .from(crewRoster)
        .where(
          and(
            eq(crewRoster.weekStart, week),
            inArray(crewRoster.projectId, jobIds)
          )
        )
    : [];
  if (roster.length) {
    const ids = Array.from(new Set(roster.map(r => r.userId)));
    const logged = new Set<string>();
    for (const t of await d
      .select({ userId: timeEntries.userId, day: timeEntries.entryDate })
      .from(timeEntries)
      .where(
        and(
          inArray(timeEntries.userId, ids),
          gte(timeEntries.entryDate, week),
          lte(timeEntries.entryDate, lastWorkday)
        )
      ))
      logged.add(`${t.userId}:${t.day}`);
    // Hours on a daily report count too, before the report is posted to time.
    for (const t of await d
      .select({ userId: dailyReportCrew.userId, day: dailyReports.reportDate })
      .from(dailyReportCrew)
      .innerJoin(dailyReports, eq(dailyReports.id, dailyReportCrew.reportId))
      .where(
        and(
          inArray(dailyReportCrew.userId, ids),
          gte(dailyReports.reportDate, week),
          lte(dailyReports.reportDate, lastWorkday)
        )
      ))
      if (t.userId != null) logged.add(`${t.userId}:${t.day}`);
    for (const o of await d
      .select({ userId: manpowerOut.userId, day: manpowerOut.day })
      .from(manpowerOut)
      .where(
        and(
          inArray(manpowerOut.userId, ids),
          gte(manpowerOut.day, week),
          lte(manpowerOut.day, lastWorkday)
        )
      ))
      logged.add(`${o.userId}:${o.day}`);
    const names = new Map(
      (
        await d
          .select({ id: users.id, name: users.name, isActive: users.isActive })
          .from(users)
          .where(inArray(users.id, ids))
      ).map(u => [u.id, u])
    );
    // Someone on two jobs' rosters is missing hours once, not once per job: the hours could be on either.
    const jobsOf = new Map<number, number[]>();
    for (const r of roster)
      jobsOf.set(r.userId, [...(jobsOf.get(r.userId) ?? []), r.projectId]);
    for (const [userId, projectIds] of jobsOf) {
      const u = names.get(userId);
      if (!u || !u.isActive) continue;
      const missing = workdays.filter(day => !logged.has(`${userId}:${day}`));
      if (!missing.length) continue;
      const projectId = projectIds[0];
      const job = byId.get(projectId)!;
      const who = u.name ?? `User ${userId}`;
      const to = Array.from(
        new Set([userId, managerOf(projectId)].filter((x): x is number => !!x))
      );
      out.push({
        rule: "no_hours",
        subject: `u${userId}:${week}`,
        projectId,
        severity: missing.length >= 2 ? "medium" : "low",
        title: `${who}: no hours for ${missing.length} ${missing.length === 1 ? "day" : "days"}`,
        detail: missing.map(dayName).join(", "),
        why:
          `${who} is on the crew roster for ${projectIds.map(id => jobLabel(byId.get(id)!)).join(" and ")} the week of ${fmtDay(week)}, ` +
          `but has no time entries, daily report hours or time off for ${listNames(missing.map(dayName), 5)}. ` +
          `Either the hours are not entered yet or the person was off and is not marked out.`,
        link: "/crew",
        needBy: today,
        owner: { userId, name: who },
        action: {
          type: "notify",
          userIds: to,
          title: `Hours missing for ${missing.map(dayName).join(", ")}`,
          body: `${who} has no hours entered on ${jobLabel(job)} for ${missing.map(dayName).join(", ")}. Enter the hours, or mark the days out.`,
          link: "/timesheet",
          label: `Remind ${people(to.length)}`,
        },
        decidePriv: "time.approve",
      });
    }
  }

  // Saved but not submitted, and submitted but not approved.
  const stale = await d
    .select({
      userId: timeEntries.userId,
      projectId: timeEntries.projectId,
      day: timeEntries.entryDate,
      hours: timeEntries.hours,
      state: timeEntries.state,
    })
    .from(timeEntries)
    .where(
      and(
        inArray(timeEntries.projectId, jobIds),
        inArray(timeEntries.state, ["saved", "submitted"]),
        lte(
          timeEntries.entryDate,
          addDays(today, -Math.min(c.t.UNSUBMITTED_DAYS, c.t.UNAPPROVED_DAYS))
        )
      )
    );
  const userIds = Array.from(new Set(stale.map(s => s.userId)));
  const userNames = new Map(
    userIds.length
      ? (
          await d
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, userIds))
        ).map(u => [u.id, u.name ?? `User ${u.id}`])
      : []
  );
  const unsub = new Map<string, typeof stale>();
  const unappr = new Map<number, typeof stale>();
  for (const s of stale) {
    if (s.projectId == null) continue;
    if (s.state === "saved" && s.day <= addDays(today, -c.t.UNSUBMITTED_DAYS)) {
      const k = `${s.userId}:${s.projectId}`;
      unsub.set(k, [...(unsub.get(k) ?? []), s]);
    }
    if (
      s.state === "submitted" &&
      s.day <= addDays(today, -c.t.UNAPPROVED_DAYS)
    )
      unappr.set(s.projectId, [...(unappr.get(s.projectId) ?? []), s]);
  }
  for (const [k, rows] of unsub) {
    const [userId, projectId] = k.split(":").map(Number);
    const job = byId.get(projectId)!;
    const hours = rows.reduce((a, r) => a + r.hours, 0);
    const oldest = rows.map(r => r.day).sort()[0];
    const who = userNames.get(userId) ?? `User ${userId}`;
    out.push({
      rule: "unsubmitted",
      subject: `u${userId}:p${projectId}`,
      projectId,
      severity: oldest <= addDays(today, -7) ? "medium" : "low",
      title: `${who}: ${hours} h saved, not submitted`,
      detail: `Oldest ${fmtDay(oldest)}`,
      why:
        `${who} has ${rows.length} ${rows.length === 1 ? "entry" : "entries"} (${hours} h) on ${jobLabel(job)} saved but not submitted, the oldest from ${fmtDay(oldest)}. ` +
        `Saved time is not approved, costed to the job, or in payroll until it is submitted.`,
      link: "/timesheet",
      needBy: today,
      action: {
        type: "notify",
        userIds: [userId],
        title: "Submit your time",
        body: `You have ${hours} h on ${jobLabel(job)} saved but not submitted, the oldest from ${fmtDay(oldest)}. Please submit it.`,
        link: "/timesheet",
        label: `Remind ${who}`,
      },
      decidePriv: "time.approve",
    });
  }
  for (const [projectId, rows] of unappr) {
    const job = byId.get(projectId)!;
    const hours = rows.reduce((a, r) => a + r.hours, 0);
    const oldest = rows.map(r => r.day).sort()[0];
    const manager = managerOf(projectId);
    const crew = Array.from(
      new Set(rows.map(r => userNames.get(r.userId) ?? `User ${r.userId}`))
    );
    out.push({
      rule: "unapproved",
      subject: `p${projectId}`,
      projectId,
      severity: oldest <= addDays(today, -7) ? "medium" : "low",
      title: `${hours} h waiting for approval`,
      detail: listNames(crew),
      why:
        `${rows.length} submitted ${rows.length === 1 ? "entry" : "entries"} (${hours} h) on ${jobLabel(job)} are not approved, the oldest from ${fmtDay(oldest)}. ` +
        `Unapproved hours are not in job cost, the forecast or payroll.`,
      link: "/approvals?tab=time",
      needBy: today,
      action: manager
        ? {
            type: "notify",
            userIds: [manager],
            title: `${job.code ?? job.name}: ${hours} h waiting for approval`,
            body: `Submitted time from ${listNames(crew, 6)} is waiting, the oldest from ${fmtDay(oldest)}.`,
            link: "/approvals?tab=time",
            label: "Remind the manager",
          }
        : null,
      decidePriv: "time.approve",
    });
  }

  // Crew shortages in the next week, company-wide.
  const setting = await getSetting<{ roleIds: number[] }>("manpower", {
    roleIds: [],
  });
  if (setting.roleIds?.length) {
    const days: string[] = [];
    for (let i = 1; days.length < c.t.SHORTAGE_DAYS && i < 14; i++)
      if (weekday(addDays(today, i))) days.push(addDays(today, i));
    const pool = await d
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.isActive, true), inArray(users.jobRoleId, setting.roleIds))
      );
    const needs = await d
      .select({
        projectId: manpowerNeeds.projectId,
        day: manpowerNeeds.day,
        headcount: manpowerNeeds.headcount,
      })
      .from(manpowerNeeds)
      .where(
        and(
          gte(manpowerNeeds.day, days[0]),
          lte(manpowerNeeds.day, days[days.length - 1])
        )
      );
    const outs = pool.length
      ? await d
          .select({ userId: manpowerOut.userId, day: manpowerOut.day })
          .from(manpowerOut)
          .where(
            and(
              inArray(
                manpowerOut.userId,
                pool.map(p => p.id)
              ),
              gte(manpowerOut.day, days[0]),
              lte(manpowerOut.day, days[days.length - 1])
            )
          )
      : [];
    const short = manpowerByDay({
      days,
      pool: pool.map(p => p.id),
      outs,
      needs,
    }).filter(x => x.short);
    if (short.length) {
      const worst = short.reduce((a, b) => (b.remaining < a.remaining ? b : a));
      out.push({
        rule: "short",
        subject: `${days[0]}`,
        projectId: null,
        severity: short[0].day === days[0] ? "high" : "medium",
        title: `Short ${-worst.remaining} ${-worst.remaining === 1 ? "hand" : "hands"} on ${dayName(worst.day)}`,
        detail: short.map(s => `${dayName(s.day)} ${s.remaining}`).join(", "),
        why:
          `The jobs' manpower needs are more than the field crew available on ${short.length} of the next ${days.length} workdays:\n` +
          short
            .map(
              s =>
                `${dayName(s.day)}: need ${s.required}, available ${s.available} (${s.out} out), short ${-s.remaining}`
            )
            .join("\n"),
        link: "/crew/lookahead",
        owner: { name: "Whoever books crews" },
        viewPriv: "resource.view",
      });
    }
  }
  return out;
}
