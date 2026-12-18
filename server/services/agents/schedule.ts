import { THRESHOLDS } from "../../../shared/agentRules";
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, lt, lte, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import {
  projects,
  sequenceReleases,
  taskAssignments,
  taskDependencies,
  tasks,
} from "../../../drizzle/schema";
import {
  addDays,
  fmtDay,
  type AgentFinding,
  type AgentSeverity,
} from "../../../shared/agents";
import { RELEASE_GATES, type ReleaseGate } from "../../../shared/release";
import { gateHold } from "../../../shared/readiness";
import { WorkCalendar } from "../../engine/calendar";
import { getCalendar } from "../calendars";
import { loadReadiness } from "../readiness";
import { jobLabel, listNames, type AgentContext } from "./types";

const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );
const short = (ids: number[]) =>
  createHash("sha1").update(ids.join(",")).digest("hex").slice(0, 12);

/** Sequences that start within this many days are checked for open gates and release items. */
export const SEQUENCE_WINDOW_DAYS = THRESHOLDS.SEQUENCE_WINDOW_DAYS.def;

/**
 * Schedule agent.
 * - overdue: open tasks whose finish date has passed (one finding per job, for the set of tasks late today).
 * - deadline: the job's forecast finish is after its deadline.
 * - sequence: a sequence starts within a week with readiness gates or release-checklist items still open.
 * - blocked: work starts soon and a finish-to-start predecessor is not done and will not be by then.
 * - unassigned: a sequence starts soon with no person, crew, role or company on it or on its tasks.
 */
export async function scheduleAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const out: AgentFinding[] = [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));

  // Who to tell about a task: the people assigned to it, then the job's manager.
  const late = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      wbs: tasks.wbs,
      finishDate: tasks.finishDate,
      percentComplete: tasks.percentComplete,
      isCritical: tasks.isCritical,
    })
    .from(tasks)
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(tasks.isSummary, false),
        eq(tasks.datesTbd, false),
        ne(tasks.status, "done"),
        lt(tasks.percentComplete, 100),
        lt(tasks.finishDate, today)
      )
    );
  const seqs = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      startDate: tasks.startDate,
    })
    .from(tasks)
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(tasks.kind, "sequence"),
        eq(tasks.status, "not_started"),
        eq(tasks.datesTbd, false),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.SEQUENCE_WINDOW_DAYS))
      )
    );
  const taskIds = [...late.map(t => t.id), ...seqs.map(t => t.id)];
  const assigned = new Map<number, number[]>();
  if (taskIds.length)
    for (const a of await d
      .select({
        taskId: taskAssignments.taskId,
        userId: taskAssignments.userId,
      })
      .from(taskAssignments)
      .where(inArray(taskAssignments.taskId, taskIds)))
      if (a.userId != null)
        assigned.set(a.taskId, [...(assigned.get(a.taskId) ?? []), a.userId]);
  const people = (projectId: number, ids: number[]) =>
    Array.from(
      new Set([
        ...ids.flatMap(id => assigned.get(id) ?? []),
        ...(byId.get(projectId)?.managerId
          ? [byId.get(projectId)!.managerId!]
          : []),
      ])
    );

  // Overdue tasks, one finding per job.
  const lateByJob = new Map<number, typeof late>();
  for (const t of late)
    lateByJob.set(t.projectId, [...(lateByJob.get(t.projectId) ?? []), t]);
  for (const [projectId, rows] of lateByJob) {
    const job = byId.get(projectId)!;
    rows.sort((a, b) => (a.finishDate ?? "").localeCompare(b.finishDate ?? ""));
    const worst = daysBetween(rows[0].finishDate!, today);
    const critical = rows.filter(r => r.isCritical).length;
    const severity: AgentSeverity =
      critical > 0 || worst > 5 ? "high" : "medium";
    const lines = rows
      .slice(0, 8)
      .map(
        r =>
          `${r.wbs ? `${r.wbs} ` : ""}${r.name}: finish ${fmtDay(r.finishDate)}, ${Math.round(r.percentComplete)}% complete${r.isCritical ? ", critical" : ""}`
      );
    const to = people(
      projectId,
      rows.map(r => r.id)
    );
    out.push({
      rule: "overdue",
      subject: `p${projectId}:${short(rows.map(r => r.id).sort((a, b) => a - b))}`,
      projectId,
      severity,
      title: `${rows.length} ${rows.length === 1 ? "task is" : "tasks are"} past finish`,
      detail: listNames(rows.map(r => r.name)),
      why:
        `These tasks are still open after their finish date${critical ? `, ${critical} on the critical path` : ""}. ` +
        `The oldest is ${worst} ${worst === 1 ? "day" : "days"} late. Either progress has not been entered or the work has slipped; ` +
        `the forecast cannot tell which until someone updates it.\n` +
        lines.join("\n") +
        (rows.length > 8 ? `\n…and ${rows.length - 8} more` : ""),
      link: `/jobs/${projectId}/tasks`,
      needBy: today,
      taskIds: rows.map(r => r.id),
      // Late work on the critical path moves the finish day for day; with float, it may not move it at all.
      delayDays: critical ? worst : null,
      action: to.length
        ? {
            type: "notify",
            userIds: to,
            title: `${job.code ?? job.name}: tasks past finish`,
            body: `Update % complete or enter a new finish date for: ${listNames(
              rows.map(r => r.name),
              6
            )}.`,
            link: `/jobs/${projectId}/tasks`,
            label: `Remind ${to.length} ${to.length === 1 ? "person" : "people"}`,
          }
        : null,
      decidePriv: "task.progress",
    });
  }

  // Forecast finish past deadline.
  for (const job of jobs)
    if (
      job.deadline &&
      job.projectedFinish &&
      job.projectedFinish > job.deadline
    ) {
      const days = daysBetween(job.deadline, job.projectedFinish);
      out.push({
        rule: "deadline",
        subject: `p${job.id}`,
        projectId: job.id,
        severity: days > 5 ? "high" : "medium",
        title: `Forecast finish ${days} ${days === 1 ? "day" : "days"} past deadline`,
        detail: `Forecast ${fmtDay(job.projectedFinish)}, deadline ${fmtDay(job.deadline)}`,
        why:
          `${jobLabel(job)} is forecast to finish ${fmtDay(job.projectedFinish)}, ${days} calendar ${days === 1 ? "day" : "days"} after the ${fmtDay(job.deadline)} deadline. ` +
          `The forecast comes from progress entered and the schedule logic. Check the critical path for what drives it, and whether a delay notice is due.`,
        link: `/jobs/${job.id}/schedule`,
        delayDays: days,
      });
    }

  // Sequences about to start with open gates or release items.
  const seqByJob = new Map<number, typeof seqs>();
  for (const s of seqs)
    seqByJob.set(s.projectId, [...(seqByJob.get(s.projectId) ?? []), s]);
  if (seqs.length) {
    const releases = new Map(
      (
        await d
          .select()
          .from(sequenceReleases)
          .where(
            inArray(
              sequenceReleases.sequenceTaskId,
              seqs.map(s => s.id)
            )
          )
      ).map(r => [r.sequenceTaskId, r])
    );
    for (const [projectId, rows] of seqByJob) {
      const readiness = await loadReadiness(d, projectId);
      for (const s of rows) {
        const hold = gateHold(readiness.byTask.get(s.id) ?? []);
        const rel = releases.get(s.id);
        const notReady = rel
          ? (Object.entries(rel.gates) as [ReleaseGate, string][])
              .filter(([, v]) => v === "not_ready")
              .map(([k]) => RELEASE_GATES[k] ?? k)
          : [];
        if (rel?.released) notReady.length = 0;
        const noChecklist = !rel;
        if (!hold.open.length && !notReady.length && !noChecklist) continue;
        const days = daysBetween(today, s.startDate!);
        const open = [
          ...hold.open.map(
            g =>
              `${g.ref}${g.forecastDate ? ` (forecast ${fmtDay(g.forecastDate)})` : " (no forecast date)"}`
          ),
          ...notReady.map(g => `Release: ${g}`),
        ];
        if (noChecklist && !hold.open.length && !notReady.length)
          open.push("No release checklist started");
        const to = people(projectId, [s.id]);
        const needBy =
          addDays(s.startDate!, -2) < today ? today : addDays(s.startDate!, -2);
        out.push({
          rule: "sequence",
          subject: `t${s.id}`,
          projectId,
          severity:
            days <= 3 ||
            (hold.holdUntil != null && hold.holdUntil >= s.startDate!)
              ? "high"
              : "medium",
          title: `${s.name} starts in ${days} ${days === 1 ? "day" : "days"} with ${open.length} open ${open.length === 1 ? "item" : "items"}`,
          detail: listNames(open),
          why:
            `${s.name} is scheduled to start ${fmtDay(s.startDate)}. ` +
            (hold.holdUntil && hold.holdUntil >= s.startDate!
              ? `An open gate is forecast for ${fmtDay(hold.holdUntil)}, on or after the start, so the start will move unless it is cleared. `
              : "") +
            `Open before the crew can go:\n` +
            open.join("\n"),
          link: `/jobs/${projectId}/readiness`,
          needBy,
          taskIds: [s.id],
          delayDays:
            hold.holdUntil != null && hold.holdUntil >= s.startDate!
              ? daysBetween(s.startDate!, hold.holdUntil) + 1
              : null,
          action: to.length
            ? {
                type: "notify",
                userIds: to,
                title: `${s.name} starts ${fmtDay(s.startDate)}: items open`,
                body: `Still open before the start: ${listNames(open, 6)}.`,
                link: `/jobs/${projectId}/readiness`,
                label: `Notify ${to.length} ${to.length === 1 ? "person" : "people"}`,
              }
            : null,
        });
      }
    }
  }
  await blockedWork(c, out);
  await unassignedSequences(c, out);
  return out;
}

/** The part of a work calendar the check needs: a date's working-day index. */
export type WorkIndex = {
  toIndex(date: string, roll?: "forward" | "backward"): number;
};

/**
 * True when a predecessor will not be finished by the time its successor starts. Lag is counted the way the scheduler
 * counts it: in working days on the job's calendar, signed, so a lead (negative lag) lets the two overlap. A
 * finish-to-start successor may start on working day `finish + lag + 1` at the earliest.
 */
export function holdsUp(
  pred: {
    status: string;
    percentComplete: number;
    finishDate: string | null;
  },
  succStart: string,
  lagDays: number,
  today: string,
  cal: WorkIndex
): boolean {
  if (pred.status === "done" || pred.percentComplete >= 100) return false;
  // No finish date, or already past its finish and still open.
  if (!pred.finishDate || pred.finishDate < today) return true;
  return (
    cal.toIndex(succStart) <=
    cal.toIndex(pred.finishDate, "backward") + Math.round(lagDays || 0)
  );
}

const WEEKDAYS = new WorkCalendar({
  workDays: [1, 2, 3, 4, 5],
  hoursPerDay: 8,
});
/** A job's work calendar; Monday to Friday when it cannot be loaded. */
async function calendarOf(calendarId: number | null): Promise<WorkIndex> {
  try {
    return await getCalendar(calendarId);
  } catch {
    return WEEKDAYS;
  }
}

async function blockedWork(c: AgentContext, out: AgentFinding[]) {
  const { d, today, jobs } = c;
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const pred = alias(tasks, "pred");
  const rows = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      startDate: tasks.startDate,
      isCritical: tasks.isCritical,
      lagDays: taskDependencies.lagDays,
      predId: pred.id,
      predName: pred.name,
      predStatus: pred.status,
      predPct: pred.percentComplete,
      predFinish: pred.finishDate,
    })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.successorId))
    .innerJoin(pred, eq(pred.id, taskDependencies.predecessorId))
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(taskDependencies.type, "FS"),
        eq(tasks.isSummary, false),
        eq(tasks.datesTbd, false),
        eq(tasks.status, "not_started"),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.BLOCKED_WINDOW_DAYS)),
        eq(pred.datesTbd, false)
      )
    );
  if (!rows.length) return;
  // Lag is in working days on each job's own calendar.
  const cals = new Map<number, WorkIndex>();
  for (const j of await d
    .select({ id: projects.id, calendarId: projects.calendarId })
    .from(projects)
    .where(
      inArray(projects.id, Array.from(new Set(rows.map(r => r.projectId))))
    ))
    cals.set(j.id, await calendarOf(j.calendarId));
  const bySucc = new Map<number, typeof rows>();
  for (const r of rows)
    if (
      holdsUp(
        {
          status: r.predStatus,
          percentComplete: r.predPct,
          finishDate: r.predFinish,
        },
        r.startDate!,
        r.lagDays,
        today,
        cals.get(r.projectId) ?? WEEKDAYS
      )
    )
      bySucc.set(r.id, [...(bySucc.get(r.id) ?? []), r]);
  if (!bySucc.size) return;
  const ids = Array.from(
    new Set(
      Array.from(bySucc.values()).flatMap(list => [
        list[0].id,
        ...list.map(r => r.predId),
      ])
    )
  );
  const assigned = new Map<number, number[]>();
  for (const a of await d
    .select({ taskId: taskAssignments.taskId, userId: taskAssignments.userId })
    .from(taskAssignments)
    .where(inArray(taskAssignments.taskId, ids)))
    if (a.userId != null)
      assigned.set(a.taskId, [...(assigned.get(a.taskId) ?? []), a.userId]);
  for (const [id, list] of bySucc) {
    const t = list[0];
    const job = byId.get(t.projectId)!;
    const days = daysBetween(today, t.startDate!);
    const to = Array.from(
      new Set([
        ...(assigned.get(id) ?? []),
        ...list.flatMap(r => assigned.get(r.predId) ?? []),
        ...(job.managerId ? [job.managerId] : []),
      ])
    );
    const lines = list.map(
      r =>
        `${r.predName}: ${Math.round(r.predPct)}% complete, ${
          r.predFinish
            ? r.predFinish < today
              ? `finish was ${fmtDay(r.predFinish)}`
              : `finishes ${fmtDay(r.predFinish)}`
            : "no finish date"
        }`
    );
    const needBy =
      addDays(t.startDate!, -2) < today ? today : addDays(t.startDate!, -2);
    out.push({
      rule: "blocked",
      subject: `t${id}`,
      projectId: t.projectId,
      severity: days <= 3 || t.isCritical ? "high" : "medium",
      title: `${t.name} starts in ${days} ${days === 1 ? "day" : "days"} behind ${list.length === 1 ? list[0].predName : `${list.length} unfinished tasks`}`,
      detail: listNames(list.map(r => r.predName)),
      why:
        `${t.name} is set to start ${fmtDay(t.startDate)} and follows work that is not finished and will not be by then. ` +
        `Either the predecessor finishes sooner, or this start moves and whoever is booked for it needs to know.\n` +
        lines.join("\n"),
      link: `/jobs/${t.projectId}/schedule`,
      needBy,
      taskIds: [id],
      action: to.length
        ? {
            type: "notify",
            userIds: to,
            title: `${job.code ?? job.name}: ${t.name} starts ${fmtDay(t.startDate)} behind unfinished work`,
            body: `Not finished ahead of it: ${listNames(
              list.map(r => r.predName),
              6
            )}.`,
            link: `/jobs/${t.projectId}/schedule`,
            label: `Notify ${to.length} ${to.length === 1 ? "person" : "people"}`,
          }
        : null,
      decidePriv: "task.progress",
    });
  }
}

async function unassignedSequences(c: AgentContext, out: AgentFinding[]) {
  const { d, today, jobs } = c;
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const seqs = await d
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      name: tasks.name,
      startDate: tasks.startDate,
    })
    .from(tasks)
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(tasks.kind, "sequence"),
        eq(tasks.status, "not_started"),
        eq(tasks.datesTbd, false),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.UNASSIGNED_WINDOW_DAYS))
      )
    );
  if (!seqs.length) return;
  const seqIds = seqs.map(s => s.id);
  const children = await d
    .select({ id: tasks.id, parentId: tasks.parentId })
    .from(tasks)
    .where(inArray(tasks.parentId, seqIds));
  const parentOf = new Map<number, number>(seqIds.map(id => [id, id]));
  for (const ch of children) if (ch.parentId) parentOf.set(ch.id, ch.parentId);
  // Anyone who does the work counts: a person, a crew, a crew role or another company. Equipment alone does not.
  const staffed = new Set<number>();
  for (const a of await d
    .select({
      taskId: taskAssignments.taskId,
      userId: taskAssignments.userId,
      crewId: taskAssignments.crewId,
      jobRoleId: taskAssignments.jobRoleId,
      companyId: taskAssignments.companyId,
    })
    .from(taskAssignments)
    .where(inArray(taskAssignments.taskId, Array.from(parentOf.keys()))))
    if (a.userId ?? a.crewId ?? a.jobRoleId ?? a.companyId)
      staffed.add(parentOf.get(a.taskId)!);
  for (const s of seqs) {
    if (staffed.has(s.id)) continue;
    const job = byId.get(s.projectId)!;
    const days = daysBetween(today, s.startDate!);
    const needBy =
      addDays(s.startDate!, -5) < today ? today : addDays(s.startDate!, -5);
    out.push({
      rule: "unassigned",
      subject: `t${s.id}`,
      projectId: s.projectId,
      severity: days <= 5 ? "high" : "medium",
      title: `${s.name} starts in ${days} ${days === 1 ? "day" : "days"} with nobody assigned`,
      why:
        `${s.name} on ${jobLabel(job)} starts ${fmtDay(s.startDate)}. No person, crew, crew role or company is assigned to it ` +
        `or to any task under it, so it does not show on anyone's workload or look-ahead.`,
      link: `/jobs/${s.projectId}/tasks`,
      needBy,
      taskIds: [s.id],
      action: job.managerId
        ? {
            type: "notify",
            userIds: [job.managerId],
            title: `${job.code ?? job.name}: ${s.name} starts ${fmtDay(s.startDate)} with nobody assigned`,
            body: "Assign a crew, a person or a company so it shows on the look-ahead.",
            link: `/jobs/${s.projectId}/tasks`,
            label: "Remind the PM",
          }
        : null,
    });
  }
}
