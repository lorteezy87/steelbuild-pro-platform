import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { addCalendarDays } from "../engine/calendar";
import {
  crewMembers,
  crews,
  equipment,
  jobRoles,
  projects,
  taskAssignments,
  tasks,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { hasJobModuleAccess, sec } from "../security/guard";
import { can, effectivePrivileges } from "../security/access";
import { getCalendar } from "../services/calendars";
import { bad, round2, zDay, zId } from "./_util";
import {
  byWeek,
  expandAssignments,
  isOverloaded,
  nextDay,
  personLoads,
  type CrewInfo,
  type WorkloadAssignment,
  type WorkloadTask,
} from "@shared/workload";

export const resourcesRouter = router({
  /**
   * Workload: allocated hours vs capacity per person, worked out per day (shared/workload.ts) and
   * summed into weeks, with each over-allocated date range and the tasks and crews behind it.
   * Also unassigned job-role demand, equipment days, and the crews with their members.
   */
  workload: protectedProcedure
    .input(
      z.object({
        weekStart: zDay,
        weeks: z.number().int().min(1).max(26).default(8),
        jobRoleId: zId.optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const s = await sec(ctx);
      if (!hasJobModuleAccess(s))
        bad("Your access type only includes Logs and Timesheets");
      if (!can(s, "resource.view", null) && s.pmProjectIds.size === 0)
        bad("You don't have access to resource workload");
      const visibleIds = Array.from(s.projectWorkspace.keys()).filter(pid =>
        effectivePrivileges(s, pid).has("project.view")
      );
      const d = await db();
      const weeks = Array.from({ length: input.weeks }, (_, i) =>
        addCalendarDays(input.weekStart, i * 7)
      );
      const days = Array.from({ length: input.weeks * 7 }, (_, i) =>
        addCalendarDays(input.weekStart, i)
      );
      const rangeEnd = days[days.length - 1];

      const rows = visibleIds.length
        ? await d
            .select({
              a: taskAssignments,
              t: tasks,
              p: {
                id: projects.id,
                code: projects.code,
                name: projects.name,
                calendarId: projects.calendarId,
              },
            })
            .from(taskAssignments)
            .innerJoin(tasks, eq(tasks.id, taskAssignments.taskId))
            .innerJoin(projects, eq(projects.id, tasks.projectId))
            .where(
              and(
                eq(projects.state, "active"),
                ne(tasks.status, "done"),
                eq(tasks.isSummary, false),
                inArray(projects.id, visibleIds)
              )
            )
        : [];
      const live = rows.filter(
        r =>
          r.t.startDate &&
          r.t.finishDate &&
          r.t.finishDate >= input.weekStart &&
          r.t.startDate <= rangeEnd
      );

      const [crewRows, memberRows] = await Promise.all([
        d.select().from(crews).orderBy(asc(crews.name)),
        d.select().from(crewMembers),
      ]);
      const crewList: (CrewInfo & { leadUserId: number | null })[] =
        crewRows.map(c => ({
          id: c.id,
          name: c.name,
          leadUserId: c.leadUserId,
          memberIds: memberRows
            .filter(m => m.crewId === c.id)
            .map(m => m.userId),
        }));
      const crewMemberIds = (id: number) =>
        crewList.find(c => c.id === id)?.memberIds ?? [];

      // One entry per task, with all of its assignment lines.
      const byTask = new Map<
        number,
        { r: (typeof live)[number]; lines: WorkloadAssignment[] }
      >();
      for (const r of live) {
        const hit = byTask.get(r.t.id);
        if (hit) hit.lines.push(r.a);
        else byTask.set(r.t.id, { r, lines: [r.a] });
      }
      const workloadTasks: WorkloadTask[] = [];
      for (const { r, lines } of Array.from(byTask.values()))
        workloadTasks.push({
          id: r.t.id,
          name: r.t.name,
          projectId: r.p.id,
          projectCode: r.p.code,
          startDate: r.t.startDate!,
          finishDate: r.t.finishDate!,
          effortHours: r.t.effortHours,
          percentComplete: r.t.percentComplete,
          calendar: await getCalendar(r.p.calendarId),
          assignments: lines,
        });

      // People on a task directly or through a crew, so timesheet-only field hands who are
      // scheduled still show. Other timesheet-only users have no schedule to show.
      const scheduled = new Set<number>();
      for (const t of workloadTasks)
        for (const p of expandAssignments(t.assignments, crewMemberIds).people)
          scheduled.add(p.userId);
      for (const c of crewList) for (const u of c.memberIds) scheduled.add(u);

      const allUsers = await d
        .select()
        .from(users)
        .where(eq(users.isActive, true));
      const listed = allUsers.filter(
        u =>
          (u.accessType !== "timesheet" || scheduled.has(u.id)) &&
          (!input.jobRoleId || u.jobRoleId === input.jobRoleId)
      );
      const loads = personLoads({
        days,
        tasks: workloadTasks,
        people: await Promise.all(
          listed.map(async u => ({
            userId: u.id,
            calendar: await getCalendar(u.calendarId),
          }))
        ),
        crews: crewList,
      });
      const crewName = new Map(crewList.map(c => [c.id, c.name]));
      const withCrewNames = (via: { direct: boolean; crewIds: number[] }) => ({
        direct: via.direct,
        crews: via.crewIds.map(id => ({
          id,
          name: crewName.get(id) ?? "Crew",
        })),
      });

      const list = listed.map(u => {
        const load = loads.get(u.id)!;
        const allocated = byWeek(load.allocated, input.weeks);
        const capacity = byWeek(load.capacity, input.weeks);
        return {
          userId: u.id,
          name: u.name ?? `User ${u.id}`,
          jobRoleId: u.jobRoleId,
          accessType: u.accessType,
          crewIds: crewList
            .filter(c => c.memberIds.includes(u.id))
            .map(c => c.id),
          capacity,
          allocated,
          /** A week is over when any one day in it is over the person's hours for that day. */
          overloaded: weeks.map((_, w) =>
            load.allocated
              .slice(w * 7, w * 7 + 7)
              .some((h, i) => isOverloaded(h, load.capacity[w * 7 + i]))
          ),
          utilization: allocated.map((h, i) =>
            capacity[i] > 0 ? Math.round((h / capacity[i]) * 100) : 0
          ),
          tasks: load.tasks.map(t => ({
            taskId: t.taskId,
            name: t.name,
            projectId: t.projectId,
            projectCode: t.projectCode,
            pct: t.pct,
            via: withCrewNames(t.via),
            hours: byWeek(t.daily, input.weeks),
          })),
          conflicts: load.conflicts.map(c => ({
            ...c,
            tasks: c.tasks.map(t => ({ ...t, via: withCrewNames(t.via) })),
          })),
        };
      });
      list.sort(
        (a, b) =>
          Number(b.conflicts.length > 0) - Number(a.conflicts.length > 0) ||
          b.allocated.reduce((x, y) => x + y, 0) -
            a.allocated.reduce((x, y) => x + y, 0) ||
          a.name.localeCompare(b.name)
      );

      // Unnamed crew-role demand and equipment days, on the job's calendar.
      const roleRows = await d.select().from(jobRoles);
      const eqRows = await d.select().from(equipment);
      const roleDemand = new Map<
        number,
        {
          jobRoleId: number;
          name: string;
          hours: number[];
          tasks: { taskId: number; name: string; projectCode: string | null }[];
        }
      >();
      const equip = new Map<
        number,
        {
          equipmentId: number;
          name: string;
          days: number[];
          tasks: {
            taskId: number;
            name: string;
            projectCode: string | null;
            days: number[];
          }[];
        }
      >();
      for (const t of workloadTasks) {
        const cal = t.calendar;
        const taskDays = Math.max(
          1,
          countDays(t.startDate, t.finishDate, x => cal.isWorkDay(x))
        );
        const { units } = expandAssignments(t.assignments, crewMemberIds);
        const remaining = 1 - Math.min(100, t.percentComplete) / 100;
        const weekDays = weeks.map(ws => {
          const we = addCalendarDays(ws, 6);
          const a = t.startDate > ws ? t.startDate : ws;
          const b = t.finishDate < we ? t.finishDate : we;
          return b >= a ? countDays(a, b, x => cal.isWorkDay(x)) : 0;
        });
        for (const a of t.assignments) {
          if (a.jobRoleId && !a.userId && !a.equipmentId && !a.crewId) {
            if (input.jobRoleId && a.jobRoleId !== input.jobRoleId) continue;
            const perDay =
              t.effortHours > 0
                ? ((t.effortHours * remaining) / taskDays) *
                  (a.allocationPct / 100 / Math.max(units, 0.01))
                : cal.hoursPerDay * (a.allocationPct / 100);
            const jr = roleRows.find(x => x.id === a.jobRoleId);
            if (!roleDemand.has(a.jobRoleId))
              roleDemand.set(a.jobRoleId, {
                jobRoleId: a.jobRoleId,
                name: jr?.name ?? "Role",
                hours: weeks.map(() => 0),
                tasks: [],
              });
            const g = roleDemand.get(a.jobRoleId)!;
            weekDays.forEach(
              (n, i) => (g.hours[i] = round2(g.hours[i] + n * perDay))
            );
            g.tasks.push({
              taskId: t.id,
              name: t.name,
              projectCode: t.projectCode,
            });
          } else if (a.equipmentId) {
            const e = eqRows.find(x => x.id === a.equipmentId);
            if (!equip.has(a.equipmentId))
              equip.set(a.equipmentId, {
                equipmentId: a.equipmentId,
                name: e?.name ?? "Equipment",
                days: weeks.map(() => 0),
                tasks: [],
              });
            const g = equip.get(a.equipmentId)!;
            weekDays.forEach((n, i) => (g.days[i] += n));
            g.tasks.push({
              taskId: t.id,
              name: t.name,
              projectCode: t.projectCode,
              days: weekDays,
            });
          }
        }
      }

      return {
        weeks,
        people: list,
        crews: crewList.map(c => ({
          id: c.id,
          name: c.name,
          leadUserId: c.leadUserId,
          memberIds: c.memberIds,
        })),
        roleDemand: Array.from(roleDemand.values()),
        equipment: Array.from(equip.values()).map(e => ({
          ...e,
          doubleBooked: e.days.map(x => x > 5),
        })),
      };
    }),

  /** Equipment conflicts: same unit assigned to overlapping tasks. */
  equipmentConflicts: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    if (!hasJobModuleAccess(s))
      bad("Your access type only includes Logs and Timesheets");
    if (!can(s, "resource.view", null) && s.pmProjectIds.size === 0)
      bad("You don't have access to resource workload");
    const visibleIds = Array.from(s.projectWorkspace.keys()).filter(pid =>
      effectivePrivileges(s, pid).has("project.view")
    );
    if (!visibleIds.length) return [];
    const d = await db();
    const rows = await d
      .select({
        equipmentId: taskAssignments.equipmentId,
        t: tasks,
        code: projects.code,
      })
      .from(taskAssignments)
      .innerJoin(tasks, eq(tasks.id, taskAssignments.taskId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(
        and(
          eq(projects.state, "active"),
          ne(tasks.status, "done"),
          inArray(projects.id, visibleIds)
        )
      );
    const byEq = new Map<number, typeof rows>();
    for (const r of rows) {
      if (!r.equipmentId || !r.t.startDate || !r.t.finishDate) continue;
      if (!byEq.has(r.equipmentId)) byEq.set(r.equipmentId, []);
      byEq.get(r.equipmentId)!.push(r);
    }
    const conflicts: {
      equipmentId: number;
      a: { taskId: number; name: string; code: string | null };
      b: { taskId: number; name: string; code: string | null };
      from: string;
      to: string;
    }[] = [];
    byEq.forEach((list, equipmentId) => {
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          const A = list[i].t;
          const B = list[j].t;
          if (A.startDate! <= B.finishDate! && B.startDate! <= A.finishDate!) {
            conflicts.push({
              equipmentId,
              a: { taskId: A.id, name: A.name, code: list[i].code },
              b: { taskId: B.id, name: B.name, code: list[j].code },
              from: A.startDate! > B.startDate! ? A.startDate! : B.startDate!,
              to: A.finishDate! < B.finishDate! ? A.finishDate! : B.finishDate!,
            });
          }
        }
    });
    const ids = Array.from(byEq.keys());
    const names = ids.length
      ? await d
          .select({ id: equipment.id, name: equipment.name })
          .from(equipment)
          .where(inArray(equipment.id, ids))
      : [];
    return conflicts.map(c => ({
      ...c,
      equipmentName:
        names.find(n => n.id === c.equipmentId)?.name ?? "Equipment",
    }));
  }),
});

/** Inclusive count of dates from a to b that pass `keep`. */
function countDays(a: string, b: string, keep: (d: string) => boolean) {
  let n = 0;
  for (let d = a; d <= b; d = nextDay(d)) if (keep(d)) n++;
  return n;
}
