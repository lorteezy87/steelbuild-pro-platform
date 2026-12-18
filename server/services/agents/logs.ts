import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import {
  readinessRecords,
  taskGates,
  tasks,
  wfApps,
  wfItems,
  wfStates,
} from "../../../drizzle/schema";
import { addDays, fmtDay, type AgentFinding } from "../../../shared/agents";
import { RESPONSIBLE_PARTIES } from "../../../shared/domain";
import type { AgentContext } from "./types";

/** The logs this agent chases. Bids, punch, risks and safety observations have their own rhythm. */
export const CHASED_APPS = [
  "rfi",
  "submittal",
  "co",
  "delay",
  "backcharge",
  "delivery_issue",
];
/**
 * States where the other party has already answered: the response date is met, and what is left is ours
 * (review and close). The agent does not chase these as past due. Matched by state name, case-insensitive.
 */
export const RESPONDED_STATES = [
  "answered",
  "approved",
  "approved as noted",
  "revise & resubmit",
  "rejected",
  "acknowledged",
  "accepted",
];
/** An item due within this many days is at risk. */
export const DUE_SOON_DAYS = THRESHOLDS.DUE_SOON_DAYS.def;
/** An open item that gates a task starting within this many days is raised to high. */
export const GATE_WINDOW_DAYS = THRESHOLDS.GATE_WINDOW_DAYS.def;

/**
 * RFIs & submittals agent: open log items past due or close to it, by their due date or response clock, and
 * whether one is holding up a task about to start. One finding per item.
 */
export async function logsAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const items = await d
    .select({
      id: wfItems.id,
      projectId: wfItems.projectId,
      number: wfItems.number,
      title: wfItems.title,
      dueDate: wfItems.dueDate,
      slaStatus: wfItems.slaStatus,
      slaDueAt: wfItems.slaDueAt,
      assigneeId: wfItems.assigneeId,
      requestorId: wfItems.requestorId,
      responsibleParty: wfItems.responsibleParty,
      costImpact: wfItems.costImpact,
      scheduleImpactDays: wfItems.scheduleImpactDays,
      linkedTaskId: wfItems.linkedTaskId,
      appKey: wfApps.key,
      appName: wfApps.name,
      prefix: wfApps.numberPrefix,
      stateName: wfStates.name,
    })
    .from(wfItems)
    .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
    .leftJoin(wfStates, eq(wfStates.id, wfItems.stateId))
    .where(
      and(
        inArray(wfItems.projectId, jobIds),
        inArray(wfApps.key, CHASED_APPS),
        isNull(wfItems.closedAt)
      )
    );
  const late = items.filter(
    i =>
      !RESPONDED_STATES.includes((i.stateName ?? "").trim().toLowerCase()) &&
      (i.slaStatus === "delayed" ||
        i.slaStatus === "at_risk" ||
        (i.dueDate != null && i.dueDate <= addDays(today, c.t.DUE_SOON_DAYS)))
  );
  if (!late.length) return [];

  // Which of these hold up a task that starts soon (through a readiness gate linked to the item).
  const holding = new Map<
    number,
    { taskId: number; name: string; startDate: string }
  >();
  const gated = await d
    .select({
      itemId: readinessRecords.linkId,
      taskId: tasks.id,
      name: tasks.name,
      startDate: tasks.startDate,
    })
    .from(readinessRecords)
    .innerJoin(taskGates, eq(taskGates.recordId, readinessRecords.id))
    .innerJoin(tasks, eq(tasks.id, taskGates.taskId))
    .where(
      and(
        eq(readinessRecords.linkType, "log"),
        inArray(
          readinessRecords.linkId,
          late.map(i => i.id)
        ),
        ne(tasks.status, "done"),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.GATE_WINDOW_DAYS))
      )
    );
  for (const g of gated)
    if (g.itemId != null && g.startDate) {
      const had = holding.get(g.itemId);
      if (!had || g.startDate < had.startDate)
        holding.set(g.itemId, {
          taskId: g.taskId,
          name: g.name,
          startDate: g.startDate,
        });
    }

  const out: AgentFinding[] = [];
  for (const i of late) {
    const projectId = i.projectId!;
    const job = byId.get(projectId)!;
    const label = `${i.prefix}-${String(i.number).padStart(3, "0")}`;
    const overdue =
      i.slaStatus === "delayed" || (i.dueDate != null && i.dueDate < today);
    const hold = holding.get(i.id);
    const party = i.responsibleParty
      ? (RESPONSIBLE_PARTIES[
          i.responsibleParty as keyof typeof RESPONSIBLE_PARTIES
        ] ?? i.responsibleParty)
      : null;
    const due = i.dueDate
      ? `due ${fmtDay(i.dueDate)}`
      : i.slaDueAt
        ? `response clock ends ${fmtDay(i.slaDueAt.toISOString().slice(0, 10))}`
        : "on the response clock";
    const to = Array.from(
      new Set(
        [i.assigneeId, i.requestorId, job.managerId].filter(
          (x): x is number => !!x
        )
      )
    ).slice(0, 3);
    out.push({
      rule: overdue ? "overdue" : "due_soon",
      subject: `w${i.id}`,
      projectId,
      severity: hold || overdue ? "high" : "medium",
      title: `${label} ${overdue ? "past due" : "due soon"}: ${i.title}`,
      detail: [
        due,
        party ? `ball in court ${party}` : null,
        hold ? `holds ${hold.name}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      why:
        `${i.appName} ${label} "${i.title}" is open and ${overdue ? "past due" : "close to due"} (${due}).` +
        (party ? ` The ball is in the ${party}'s court.` : "") +
        (hold
          ? ` It is a readiness gate for ${hold.name}, which starts ${fmtDay(hold.startDate)}: the start moves if it is not answered.`
          : "") +
        (i.appKey === "rfi" || i.appKey === "submittal"
          ? " Follow up with the reviewer, and note the date you asked."
          : ""),
      link: `/jobs/${projectId}/logs/${i.appKey}/${i.id}`,
      needBy: hold
        ? addDays(hold.startDate, -3) < today
          ? today
          : addDays(hold.startDate, -3)
        : today,
      taskIds: Array.from(
        new Set(
          [hold?.taskId, i.linkedTaskId].filter((x): x is number => x != null)
        )
      ),
      // Whoever the item is assigned to; failing that, the party whose court the ball is in.
      owner: i.assigneeId
        ? { userId: i.assigneeId, name: "" }
        : party
          ? { name: party }
          : undefined,
      dollars: i.costImpact > 0 ? i.costImpact : null,
      delayDays: i.scheduleImpactDays > 0 ? i.scheduleImpactDays : null,
      action: to.length
        ? {
            type: "notify",
            userIds: to,
            title: `${job.code ?? job.name}: follow up ${label}`,
            body: `${label} "${i.title}" is ${overdue ? "past due" : "due soon"} (${due}).${hold ? ` It holds ${hold.name}, starting ${fmtDay(hold.startDate)}.` : ""} Follow up${party ? ` with the ${party}` : ""}.`,
            link: `/jobs/${projectId}/logs/${i.appKey}/${i.id}`,
            label: `Remind ${to.length} ${to.length === 1 ? "person" : "people"}`,
          }
        : null,
      viewPriv: "log.view",
      decidePriv: "log.edit",
    });
  }
  return out;
}
