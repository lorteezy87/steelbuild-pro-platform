import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  dailyReportCrew,
  dailyReports,
  deliveries,
  drawingSheets,
  jobRoles,
  projects,
  taskAssignments,
  companies,
  crews,
  tasks,
  users,
  wfApps,
  wfItems,
  wfStates,
} from "../../drizzle/schema";
import {
  activeInWindow,
  dateInWindow,
  dayColumns,
  detectHolds,
  lookaheadWindow,
  relatedTaskIds,
  type LookaheadResult,
  type RfiHoldSource,
  type WeekStart,
} from "@shared/lookahead";
import { deliveryRisk } from "@shared/delivery";
import { db } from "../db";
import { effectivePrivileges } from "../security/access";
import { hasJobModuleAccess, sec, visibleProjects } from "../security/guard";
import { getCalendar, orgToday } from "./calendars";
import { loadPrefsFor } from "./prefs";

type Ctx = Parameters<typeof sec>[0];
export const FOREMAN_FILTER_EXPLANATION =
  "Foreman / crew lead matches task assignees (including inherited sequence assignments), or daily-report foremen with crew/task lines in this window. A foreman's report without task lines covers that job. Unassigned deliveries stay at job level; unlinked RFIs and drawings are job-level holds.";
export async function loadLookahead(
  ctx: Ctx,
  input: {
    projectIds?: number[];
    from?: string;
    weekStart?: WeekStart;
    foreman?: number;
  }
): Promise<LookaheadResult> {
  const s = await sec(ctx);
  if (!hasJobModuleAccess(s))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Your access type does not include job look-ahead planning",
    });
  const today = await orgToday();
  const prefs = (await loadPrefsFor([ctx.user.id])).get(ctx.user.id);
  const window = lookaheadWindow(
    input.from ?? today,
    input.weekStart ?? prefs?.formats.weekStart ?? "mon"
  );
  const d = await db();
  const visible = await visibleProjects(ctx);
  const availableJobs = visible.length
    ? await d
        .select({
          id: projects.id,
          name: projects.name,
          code: projects.code,
          calendarId: projects.calendarId,
        })
        .from(projects)
        .where(inArray(projects.id, visible))
        .orderBy(asc(projects.code), asc(projects.name))
    : [];
  const selected = availableJobs.filter(
    p => input.projectIds === undefined || input.projectIds.includes(p.id)
  );
  const pids = selected.map(p => p.id);
  const result: LookaheadResult = {
    window,
    today,
    jobs: [],
    availableJobs: availableJobs.map(({ id, name, code }) => ({
      id,
      name,
      code,
    })),
    people: [],
    foreman: input.foreman ?? null,
    filterExplanation: FOREMAN_FILTER_EXPLANATION,
  };
  if (!pids.length) return result;
  const logPids = pids.filter(id => effectivePrivileges(s, id).has("log.view"));
  const [allTasks, loads, sheets, rfiRows, reports] = await Promise.all([
    d
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        parentId: tasks.parentId,
        kind: tasks.kind,
        name: tasks.name,
        wbs: tasks.wbs,
        startDate: tasks.startDate,
        finishDate: tasks.finishDate,
        status: tasks.status,
        percentComplete: tasks.percentComplete,
      })
      .from(tasks)
      .where(inArray(tasks.projectId, pids))
      .orderBy(asc(tasks.sortOrder), asc(tasks.id)),
    d
      .select({
        id: deliveries.id,
        projectId: deliveries.projectId,
        sequenceTaskId: deliveries.sequenceTaskId,
        loadNumber: deliveries.loadNumber,
        needDate: deliveries.needDate,
        promisedDate: deliveries.promisedDate,
        receivedDate: deliveries.receivedDate,
        status: deliveries.status,
      })
      .from(deliveries)
      .where(inArray(deliveries.projectId, pids)),
    d
      .select({
        id: drawingSheets.id,
        projectId: drawingSheets.projectId,
        sequenceTaskId: drawingSheets.sequenceTaskId,
        sheetNumber: drawingSheets.sheetNumber,
        status: drawingSheets.status,
        holdReason: drawingSheets.holdReason,
      })
      .from(drawingSheets)
      .where(inArray(drawingSheets.projectId, pids)),
    logPids.length
      ? d
          .select({
            id: wfItems.id,
            projectId: wfItems.projectId,
            linkedTaskId: wfItems.linkedTaskId,
            linkedDeliveryId: wfItems.linkedDeliveryId,
            title: wfItems.title,
            number: wfItems.number,
            closedAt: wfItems.closedAt,
            prefix: wfApps.numberPrefix,
            appKey: wfApps.key,
            category: wfStates.category,
          })
          .from(wfItems)
          .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
          .innerJoin(wfStates, eq(wfStates.id, wfItems.stateId))
          .where(
            and(inArray(wfItems.projectId, logPids), eq(wfApps.key, "rfi"))
          )
      : [],
    d
      .select({
        id: dailyReports.id,
        projectId: dailyReports.projectId,
        foremanId: dailyReports.foremanId,
      })
      .from(dailyReports)
      .where(
        and(
          inArray(dailyReports.projectId, pids),
          gte(dailyReports.reportDate, window.from),
          lte(dailyReports.reportDate, window.to)
        )
      ),
  ]);
  const tids = allTasks.map(t => t.id);
  const [assignments, crew] = await Promise.all([
    tids.length
      ? d
          .select({
            taskId: taskAssignments.taskId,
            userId: taskAssignments.userId,
            name: users.name,
            roleName: jobRoles.name,
            companyId: taskAssignments.companyId,
            companyName: companies.name,
            crewName: crews.name,
            crewLeadId: crews.leadUserId,
          })
          .from(taskAssignments)
          .leftJoin(users, eq(users.id, taskAssignments.userId))
          .leftJoin(jobRoles, eq(jobRoles.id, taskAssignments.jobRoleId))
          .leftJoin(companies, eq(companies.id, taskAssignments.companyId))
          .leftJoin(crews, eq(crews.id, taskAssignments.crewId))
          .where(inArray(taskAssignments.taskId, tids))
      : [],
    reports.length
      ? d
          .select({
            reportId: dailyReportCrew.reportId,
            taskId: dailyReportCrew.taskId,
          })
          .from(dailyReportCrew)
          .where(
            inArray(
              dailyReportCrew.reportId,
              reports.map(r => r.id)
            )
          )
      : [],
  ]);
  const peopleIds = [
    ...new Set(
      [
        ...assignments.map(a => a.userId),
        ...assignments.map(a => a.crewLeadId),
        ...reports.map(r => r.foremanId),
      ].filter((id): id is number => id != null)
    ),
  ];
  result.people = peopleIds.length
    ? (
        await d
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, peopleIds))
          .orderBy(asc(users.name))
      ).map(u => ({ id: u.id, name: u.name ?? `Person ${u.id}` }))
    : [];
  const rfis: RfiHoldSource[] = rfiRows.map(r => ({
    ...r,
    linkedTaskId:
      r.linkedTaskId ??
      loads.find(
        l => l.id === r.linkedDeliveryId && l.projectId === r.projectId
      )?.sequenceTaskId ??
      null,
    label: `${r.prefix}-${String(r.number).padStart(3, "0")}`,
    closed: r.category === "end" || r.closedAt != null,
  }));
  const deliveryRows = loads.map(l => ({
    ...l,
    risk: deliveryRisk(l, today),
    href: `/jobs/${l.projectId}/deliveries/${l.id}`,
  }));
  for (const p of selected) {
    const projectTasks = allTasks.filter(t => t.projectId === p.id);
    const cal = await getCalendar(p.calendarId);
    const columns = dayColumns(window, date => cal.isWorkDay(date));
    const rows = projectTasks
      .filter(t => activeInWindow(t, window))
      .map(t => {
        const related = relatedTaskIds(t, projectTasks);
        // Ancestor assignments flow down; descendant assignments summarize up for sequences.
        const assigned = assignments.filter(a => related.has(a.taskId));
        const matchesForeman =
          !input.foreman ||
          assigned.some(
            a => a.userId === input.foreman || a.crewLeadId === input.foreman
          ) ||
          reports.some(r => {
            if (r.projectId !== p.id || r.foremanId !== input.foreman)
              return false;
            const taskLines = crew.filter(
              c => c.reportId === r.id && c.taskId != null
            );
            return (
              !taskLines.length || taskLines.some(c => related.has(c.taskId!))
            );
          });
        if (!matchesForeman) return null;
        return {
          ...t,
          href: `/jobs/${p.id}/tasks?task=${t.id}`,
          assignees: Array.from(
            new Map(
              assigned.map(a => [
                `${a.userId ?? (a.crewName ? "crew" : a.companyId ? "company" : "role")}:${a.name ?? a.crewName ?? a.roleName ?? a.companyName}`,
                {
                  id: a.userId ?? (a.crewName ? a.crewLeadId : null),
                  name:
                    a.name ??
                    a.crewName ??
                    a.roleName ??
                    a.companyName ??
                    "Unassigned crew",
                },
              ])
            ).values()
          ),
          holds: detectHolds(
            t,
            related,
            { rfis, drawings: sheets, loads },
            today
          ),
          deliveries: deliveryRows.filter(
            l =>
              l.projectId === p.id &&
              l.sequenceTaskId != null &&
              related.has(l.sequenceTaskId) &&
              (dateInWindow(l.needDate, window) ||
                dateInWindow(l.promisedDate, window))
          ),
        };
      })
      .filter((r): r is NonNullable<typeof r> => r != null);
    const relatedVisible = new Set(
      rows.flatMap(t => [...relatedTaskIds(t, projectTasks)])
    );
    const hasForemanJobReport = reports.some(
      r => r.projectId === p.id && r.foremanId === input.foreman
    );
    const jobDeliveries = deliveryRows.filter(
      l =>
        l.projectId === p.id &&
        (dateInWindow(l.needDate, window) ||
          dateInWindow(l.promisedDate, window)) &&
        (!input.foreman ||
          (l.sequenceTaskId != null
            ? relatedVisible.has(l.sequenceTaskId)
            : rows.length > 0 || hasForemanJobReport))
    );
    if (!input.foreman || rows.length || jobDeliveries.length)
      result.jobs.push({
        id: p.id,
        name: p.name,
        code: p.code,
        columns,
        rows,
        deliveries: jobDeliveries,
      });
  }
  return result;
}
