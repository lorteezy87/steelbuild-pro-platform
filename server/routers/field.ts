import { and, asc, eq, gte, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import { addDays } from "@shared/dashboardWidgets";
import {
  dailyReportCrew,
  dailyReports,
  deliveries,
  safetyForms,
  safetyFormSignatures,
  projects,
  tasks,
  wfApps,
  wfItems,
  wfStates,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { db } from "../db";
import { effectivePrivileges } from "../security/access";
import { hasJobModuleAccess, sec } from "../security/guard";
import { orgToday } from "../services/calendars";
import { itemLabel } from "../services/wf";
import { expiringCerts, keepsCerts } from "./safety";

/** Logs a foreman raises and works from the field, in the order they show on Today. */
export const FIELD_LOGS = ["rfi", "safety", "punch", "delivery_issue"] as const;

/** Past its due date, or past its deadline clock (a notice window, say) when it has no due date. */
export function isOverdue(
  i: { dueDate: string | null; slaStatus: string },
  today: string
) {
  return i.slaStatus === "delayed" || (!!i.dueDate && i.dueDate < today);
}

/**
 * Today on the foreman's jobs: the daily report to do, loads coming in, sequences being set, and open
 * field items. Only active jobs the person is on, so a foreman never lands on the office portfolio.
 */
export const fieldRouter = router({
  today: protectedProcedure.query(async ({ ctx }) => {
    const s = await sec(ctx);
    const today = await orgToday();
    if (!hasJobModuleAccess(s)) return { today, jobs: [], certs: [] };
    const ids: number[] = [];
    s.projectWorkspace.forEach((_ws, pid) => {
      if (effectivePrivileges(s, pid).has("project.view")) ids.push(pid);
    });
    if (!ids.length) return { today, jobs: [], certs: [] };
    const d = await db();
    const jobs = await d
      .select({ id: projects.id, code: projects.code, name: projects.name })
      .from(projects)
      .where(and(inArray(projects.id, ids), eq(projects.state, "active")))
      .orderBy(asc(projects.code), asc(projects.name));
    if (!jobs.length) return { today, jobs: [], certs: [] };
    const jobIds = jobs.map(j => j.id);
    const soon = addDays(today, 2);
    const [reports, loads, seqs, apps] = await Promise.all([
      d
        .select({
          id: dailyReports.id,
          projectId: dailyReports.projectId,
          status: dailyReports.status,
          foremanId: dailyReports.foremanId,
        })
        .from(dailyReports)
        .where(
          and(
            inArray(dailyReports.projectId, jobIds),
            eq(dailyReports.reportDate, today)
          )
        ),
      d
        .select({
          id: deliveries.id,
          projectId: deliveries.projectId,
          loadNumber: deliveries.loadNumber,
          needDate: deliveries.needDate,
          promisedDate: deliveries.promisedDate,
          status: deliveries.status,
          pieces: deliveries.pieces,
          tons: deliveries.tons,
        })
        .from(deliveries)
        .where(
          and(
            inArray(deliveries.projectId, jobIds),
            inArray(deliveries.status, ["scheduled", "shipped"]),
            or(
              lte(deliveries.needDate, soon),
              lte(deliveries.promisedDate, soon)
            )
          )
        )
        .orderBy(asc(deliveries.needDate), asc(deliveries.loadNumber)),
      d
        .select({
          id: tasks.id,
          projectId: tasks.projectId,
          wbs: tasks.wbs,
          name: tasks.name,
          percentComplete: tasks.percentComplete,
          finishDate: tasks.finishDate,
        })
        .from(tasks)
        .where(
          and(
            inArray(tasks.projectId, jobIds),
            eq(tasks.isSummary, false),
            lte(tasks.startDate, today),
            gte(tasks.finishDate, addDays(today, -7)),
            ne(tasks.status, "done"),
            lt(tasks.percentComplete, 100)
          )
        )
        .orderBy(asc(tasks.finishDate), asc(tasks.wbs)),
      d
        .select({
          id: wfApps.id,
          key: wfApps.key,
          name: wfApps.name,
          numberPrefix: wfApps.numberPrefix,
        })
        .from(wfApps)
        .where(inArray(wfApps.key, [...FIELD_LOGS])),
    ]);
    const canLogs = (pid: number) =>
      effectivePrivileges(s, pid).has("log.view");
    const logJobs = jobIds.filter(canLogs);
    const open =
      apps.length && logJobs.length
        ? await d
            .select({
              id: wfItems.id,
              projectId: wfItems.projectId,
              appId: wfItems.appId,
              number: wfItems.number,
              title: wfItems.title,
              assigneeId: wfItems.assigneeId,
              dueDate: wfItems.dueDate,
              slaStatus: wfItems.slaStatus,
              stateName: wfStates.name,
            })
            .from(wfItems)
            .innerJoin(wfStates, eq(wfStates.id, wfItems.stateId))
            .where(
              and(
                inArray(wfItems.projectId, logJobs),
                inArray(
                  wfItems.appId,
                  apps.map(a => a.id)
                ),
                ne(wfStates.category, "end")
              )
            )
            .orderBy(asc(wfItems.dueDate), asc(wfItems.id))
        : [];
    // Today's JHAs and toolbox talks, and expired / expiring cards of the crews on these jobs (last two weeks).
    const forms = await d
      .select({
        id: safetyForms.id,
        projectId: safetyForms.projectId,
        kind: safetyForms.kind,
        title: safetyForms.title,
        status: safetyForms.status,
        signed: sql<number>`(select count(*) from ${safetyFormSignatures} where ${safetyFormSignatures.formId} = ${safetyForms.id})`,
      })
      .from(safetyForms)
      .where(
        and(
          inArray(safetyForms.projectId, jobIds),
          eq(safetyForms.formDate, today)
        )
      );
    const crew = keepsCerts(s)
      ? await d
          .selectDistinct({ userId: dailyReportCrew.userId })
          .from(dailyReportCrew)
          .innerJoin(
            dailyReports,
            eq(dailyReports.id, dailyReportCrew.reportId)
          )
          .where(
            and(
              inArray(dailyReports.projectId, jobIds),
              gte(dailyReports.reportDate, addDays(today, -14))
            )
          )
      : [];
    const certs = await expiringCerts(
      Array.from(
        new Set([
          ctx.user.id,
          ...crew.map(c => c.userId).filter((x): x is number => x != null),
        ])
      ),
      today
    );
    return {
      today,
      certs,
      jobs: jobs.map(j => {
        const privs = effectivePrivileges(s, j.id);
        const rs = reports.filter(r => r.projectId === j.id);
        const report =
          rs.find(r => r.foremanId === ctx.user.id) ?? rs[0] ?? null;
        const items = open.filter(i => i.projectId === j.id);
        return {
          ...j,
          canReport: privs.has("dailyreport.create"),
          canReceive: privs.has("delivery.edit"),
          canLog: privs.has("log.create"),
          report: report ? { id: report.id, status: report.status } : null,
          safety: forms
            .filter(f => f.projectId === j.id)
            .map(f => ({ ...f, signed: Number(f.signed) })),
          loads: loads
            .filter(l => l.projectId === j.id)
            .map(l => ({
              ...l,
              late: !!l.needDate && l.needDate < today,
              due: l.needDate ?? l.promisedDate,
            }))
            .slice(0, 6),
          sequences: seqs.filter(t => t.projectId === j.id).slice(0, 6),
          logs: apps
            .map(a => {
              const mine = items.filter(i => i.appId === a.id);
              return {
                key: a.key,
                name: a.name,
                open: mine.length,
                overdue: mine.filter(i => isOverdue(i, today)).length,
              };
            })
            .sort(
              (a, b) =>
                FIELD_LOGS.indexOf(a.key as (typeof FIELD_LOGS)[number]) -
                FIELD_LOGS.indexOf(b.key as (typeof FIELD_LOGS)[number])
            ),
          mine: items
            .filter(i => i.assigneeId === ctx.user.id)
            .slice(0, 8)
            .map(i => {
              const app = apps.find(a => a.id === i.appId)!;
              return {
                id: i.id,
                appKey: app.key,
                label: itemLabel(app, i),
                title: i.title,
                state: i.stateName,
                dueDate: i.dueDate,
                overdue: isOverdue(i, today),
              };
            }),
        };
      }),
    };
  }),
});
