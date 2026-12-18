import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import {
  equipment,
  equipmentBookings,
  projects,
  taskAssignments,
  tasks,
} from "../../../drizzle/schema";
import { addDays, fmtDay, type AgentFinding } from "../../../shared/agents";
import { conflictPairs, reservesEquipment } from "../../../shared/equipmentCal";
import { jobLabel, type AgentContext } from "./types";

const daysBetween = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000
  );

export type BookingSpan = {
  equipmentId: number;
  projectId: number;
  startDate: string;
  endDate: string;
  status: string;
};

/**
 * True when bookings of this equipment on this job cover every day from `start` to `end`. Several bookings back to
 * back count; a cancelled or released booking does not.
 */
export function covered(
  bookings: BookingSpan[],
  equipmentId: number,
  projectId: number,
  start: string,
  end: string
): boolean {
  const spans = bookings
    .filter(
      b =>
        b.equipmentId === equipmentId &&
        b.projectId === projectId &&
        reservesEquipment(b.status) &&
        b.endDate >= start &&
        b.startDate <= end
    )
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  let next = start;
  for (const b of spans) {
    if (b.startDate > next) return false;
    if (b.endDate >= next) next = addDays(b.endDate, 1);
    if (next > end) return true;
  }
  return next > end;
}

/**
 * Equipment agent.
 * - unbooked: a task that starts soon has a crane or other equipment on it, and no booking covers the task's dates.
 * - overlap: one piece of equipment has two live bookings on the same days in the coming weeks.
 */
export async function equipmentAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const out: AgentFinding[] = [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));

  // Tasks starting soon with equipment on them.
  const lines = await d
    .select({
      taskId: tasks.id,
      projectId: tasks.projectId,
      taskName: tasks.name,
      startDate: tasks.startDate,
      finishDate: tasks.finishDate,
      isCritical: tasks.isCritical,
      equipmentId: equipment.id,
      equipmentName: equipment.name,
    })
    .from(taskAssignments)
    .innerJoin(tasks, eq(tasks.id, taskAssignments.taskId))
    .innerJoin(equipment, eq(equipment.id, taskAssignments.equipmentId))
    .where(
      and(
        inArray(tasks.projectId, jobIds),
        eq(tasks.isSummary, false),
        eq(tasks.datesTbd, false),
        ne(tasks.status, "done"),
        eq(equipment.isActive, true),
        gte(tasks.startDate, today),
        lte(tasks.startDate, addDays(today, c.t.EQUIPMENT_WINDOW_DAYS))
      )
    );
  const horizon = addDays(
    today,
    Math.max(c.t.EQUIPMENT_WINDOW_DAYS, c.t.EQUIPMENT_OVERLAP_DAYS)
  );
  // Every live booking that touches the window, on any job: a double booking can be with a job that is not active.
  const bookings = await d
    .select({
      id: equipmentBookings.id,
      equipmentId: equipmentBookings.equipmentId,
      projectId: equipmentBookings.projectId,
      startDate: equipmentBookings.startDate,
      endDate: equipmentBookings.endDate,
      status: equipmentBookings.status,
    })
    .from(equipmentBookings)
    .where(gte(equipmentBookings.endDate, today));

  const seen = new Set<string>();
  for (const l of lines) {
    const key = `${l.taskId}:${l.equipmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const start = l.startDate!;
    const end = l.finishDate && l.finishDate >= start ? l.finishDate : start;
    if (covered(bookings, l.equipmentId, l.projectId, start, end)) continue;
    const job = byId.get(l.projectId)!;
    const days = daysBetween(today, start);
    const needBy = addDays(start, -5) < today ? today : addDays(start, -5);
    out.push({
      rule: "unbooked",
      subject: `t${l.taskId}:e${l.equipmentId}`,
      projectId: l.projectId,
      severity: days <= 5 || l.isCritical ? "high" : "medium",
      title: `${l.equipmentName} is not booked for ${l.taskName}`,
      detail: `${fmtDay(start)}${end !== start ? ` to ${fmtDay(end)}` : ""}`,
      why:
        `${l.taskName} on ${jobLabel(job)} runs ${fmtDay(start)}${end !== start ? ` to ${fmtDay(end)}` : ""} and has ${l.equipmentName} assigned to it. ` +
        `No booking of ${l.equipmentName} on this job covers all of those days, so nothing holds it for the work.`,
      link: `/equipment`,
      needBy,
      taskIds: [l.taskId],
      owner: { name: "Whoever books equipment" },
      action: job.managerId
        ? {
            type: "notify",
            userIds: [job.managerId],
            title: `${job.code ?? job.name}: book ${l.equipmentName} for ${l.taskName}`,
            body: `It is on the task from ${fmtDay(start)}${end !== start ? ` to ${fmtDay(end)}` : ""} with no booking for those days.`,
            link: `/equipment`,
            label: "Remind the PM",
          }
        : null,
    });
  }

  // Double bookings inside the look-ahead, where at least one side is an active job.
  const live = bookings.filter(
    b => b.startDate <= horizon && reservesEquipment(b.status)
  );
  const pairs = conflictPairs(live).filter(
    p => byId.has(p.a.projectId) || byId.has(p.b.projectId)
  );
  if (pairs.length) {
    const equipIds = Array.from(new Set(pairs.map(p => p.a.equipmentId)));
    const names = new Map(
      (
        await d
          .select({ id: equipment.id, name: equipment.name })
          .from(equipment)
          .where(inArray(equipment.id, equipIds))
      ).map(e => [e.id, e.name])
    );
    const otherIds = Array.from(
      new Set(pairs.flatMap(p => [p.a.projectId, p.b.projectId]))
    );
    const jobInfo = new Map(
      (
        await d
          .select({
            id: projects.id,
            code: projects.code,
            name: projects.name,
            managerId: projects.managerId,
          })
          .from(projects)
          .where(inArray(projects.id, otherIds))
      ).map(j => [j.id, j])
    );
    for (const p of pairs) {
      // The finding sits on an active job; the earlier booking's job when both are.
      const [a, b] =
        byId.has(p.a.projectId) &&
        (!byId.has(p.b.projectId) || p.a.startDate <= p.b.startDate)
          ? [p.a, p.b]
          : [p.b, p.a];
      const from = a.startDate > b.startDate ? a.startDate : b.startDate;
      const to = a.endDate < b.endDate ? a.endDate : b.endDate;
      const name = names.get(a.equipmentId) ?? "Equipment";
      const ja = jobInfo.get(a.projectId);
      const jb = jobInfo.get(b.projectId);
      const same = a.projectId === b.projectId;
      const tell = Array.from(
        new Set([ja?.managerId, jb?.managerId].filter((x): x is number => !!x))
      );
      const where = same
        ? `twice on ${ja ? jobLabel(ja) : "this job"}`
        : `on ${ja ? jobLabel(ja) : "one job"} and ${jb ? jobLabel(jb) : "another job"}`;
      const days = daysBetween(today, from < today ? today : from);
      out.push({
        rule: "overlap",
        subject: `b${Math.min(a.id, b.id)}:b${Math.max(a.id, b.id)}`,
        projectId: a.projectId,
        severity: days <= 7 ? "high" : "medium",
        title: `${name} is booked ${same ? "twice" : "on two jobs"} ${from === to ? fmtDay(from) : `${fmtDay(from)} to ${fmtDay(to)}`}`,
        detail: same
          ? undefined
          : `${ja?.code ?? ja?.name ?? ""} and ${jb?.code ?? jb?.name ?? ""}`,
        why:
          `${name} has two live bookings ${where} that share ${from === to ? fmtDay(from) : `${fmtDay(from)} to ${fmtDay(to)}`}. ` +
          `One of them moves, or a second machine is needed for those days.`,
        link: `/equipment`,
        needBy: addDays(from, -3) < today ? today : addDays(from, -3),
        owner: { name: "Whoever books equipment" },
        action: tell.length
          ? {
              type: "notify",
              userIds: tell,
              title: `${name} is double booked ${from === to ? fmtDay(from) : `${fmtDay(from)} to ${fmtDay(to)}`}`,
              body: `It is booked ${where} on the same days. Sort out which booking moves.`,
              link: `/equipment`,
              label: `Notify ${tell.length} ${tell.length === 1 ? "PM" : "PMs"}`,
            }
          : null,
      });
    }
  }
  return out;
}
