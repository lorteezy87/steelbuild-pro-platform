import { and, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import {
  BUILTIN_WIDGETS,
  KPI_MEASURES,
  addDays,
  agingBuckets,
  dashboardFiltersSchema,
  inDashboardRange,
  intersectDashboardProjects,
  kpiConfigSchema,
  kpiStatus,
  mondayOf,
  resolveDashboardRange,
  type BuiltinKey,
  type DashboardFiltersInput,
  type MeasureKey,
  type WidgetData,
} from "@shared/dashboardWidgets";
import { deliveryRisk } from "@shared/delivery";
import {
  companies,
  dailyReportProgress,
  dailyReports,
  deliveries,
  drawingSheets,
  projects,
  tasks,
  timeEntries,
  wfApps,
  wfItems,
  wfStates,
  type DashboardWidget,
} from "../../drizzle/schema";
import type { TrpcContext } from "../_core/context";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import { can } from "../security/access";
import {
  financialChecker,
  hasJobModuleAccess,
  sec,
  visibleProjects,
} from "../security/guard";
import { tonsCurve } from "../routers/dashboard";
import { getValues } from "./customFields";
import { orgToday } from "./calendars";
import { itemLabel } from "./wf";
import { runReport } from "./reports";

type Ctx = Parameters<typeof sec>[0];
const round = (n: number) => Math.round(n * 100) / 100;
export type WidgetReport = {
  id: number;
  name: string;
  config: Parameters<typeof runReport>[1];
};
export type RenderedDashboardWidget = DashboardWidget & {
  report: WidgetReport | null;
  result: Awaited<ReturnType<typeof runReport>> | null;
  data: WidgetData | null;
  error: string | null;
};

/** A request-local engine. No data is cached between viewers or permission contexts. */
export async function dashboardWidgetEngine(
  ctx: Ctx,
  rawFilters?: DashboardFiltersInput | null
) {
  const s = await sec(ctx);
  const d = await db();
  const today = await orgToday();
  const filters = dashboardFiltersSchema.parse(rawFilters ?? {});
  const projectIds = intersectDashboardProjects(
    await visibleProjects(ctx),
    filters.projectIds,
    filters.workspaceId,
    s.projectWorkspace
  );
  const range = resolveDashboardRange(filters.range, today);
  const params = { projectIds, ...range };
  const moduleAccess = hasJobModuleAccess(s);
  // Bids are global, not job rows. An unrestricted dashboard should not discard
  // them merely because its viewer also has visible jobs. Explicit job/workspace
  // filters still exclude global rows, as the report engine's parameters require.
  const reportParams = (report: WidgetReport) =>
    report.config.source === "bids" &&
    filters.projectIds === undefined &&
    filters.workspaceId === undefined
      ? range
      : params;
  const moduleIds = moduleAccess ? projectIds : [];
  const fin = financialChecker(s);
  const finIds = moduleIds.filter(fin);
  const logIds = projectIds.filter(pid => can(s, "log.view", pid));
  const org = await getSetting<{ timezone?: string }>("org", {});
  const dateFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: org.timezone || "America/Phoenix",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const civilDay = (date: Date) => {
    const parts = dateFormatter.formatToParts(date);
    return ["year", "month", "day"]
      .map(k => parts.find(p => p.type === k)?.value)
      .join("-");
  };
  const jobs = projectIds.length
    ? await d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects)
        .where(inArray(projects.id, projectIds))
    : [];
  const jobLabel = (pid: number | null) =>
    jobs.find(j => j.id === pid)?.code ||
    jobs.find(j => j.id === pid)?.name ||
    "";
  const memo = new Map<string, Promise<unknown>>();
  function once<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (!memo.has(key)) memo.set(key, load());
    return memo.get(key) as Promise<T>;
  }
  const table = (
    columns: Extract<WidgetData, { kind: "table" }>["columns"],
    rows: Record<string, unknown>[]
  ): WidgetData => ({
    kind: "table",
    columns,
    rows: rows.slice(0, 100),
    total: rows.length,
  });
  const series = (
    rows: { label: string; value: number }[],
    unit: Extract<WidgetData, { kind: "series" }>["unit"] = "number"
  ): WidgetData => ({ kind: "series", series: rows, unit });
  const logs = () =>
    once("logs", async () => {
      const conditions = [];
      if (logIds.length)
        conditions.push(
          and(
            inArray(wfItems.projectId, logIds),
            inArray(wfApps.key, ["rfi", "delay"])
          )
        );
      if (finIds.length)
        conditions.push(
          and(
            inArray(wfItems.projectId, finIds),
            inArray(wfApps.key, ["co", "backcharge"])
          )
        );
      if (!conditions.length) return [];
      return (
        await d
          .select({ item: wfItems, app: wfApps, state: wfStates })
          .from(wfItems)
          .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
          .innerJoin(wfStates, eq(wfStates.id, wfItems.stateId))
          .where(or(...conditions))
      ).filter(r => inDashboardRange(civilDay(r.item.createdAt), range));
    });
  const riskyDeliveries = () =>
    once("deliveries", async () => {
      if (!moduleIds.length) return [];
      const rows = await d
        .select({ dl: deliveries, fabricator: companies.name })
        .from(deliveries)
        .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
        .where(inArray(deliveries.projectId, moduleIds));
      return rows
        .map(r => ({
          ...r.dl,
          fabricator: r.fabricator,
          risk: deliveryRisk(r.dl, today),
          job: jobLabel(r.dl.projectId),
        }))
        .filter(
          r =>
            ["late", "at_risk"].includes(r.risk) &&
            (r.receivedDate == null || r.receivedDate >= addDays(today, -14)) &&
            inDashboardRange(r.needDate ?? r.promisedDate, range)
        )
        .sort((a, b) =>
          (a.needDate ?? "9999").localeCompare(b.needDate ?? "9999")
        );
    });
  const money = () =>
    once("money", async () => {
      const rows = (await logs()).filter(
        r => r.app.key === "co" || r.app.key === "backcharge"
      );
      const out = { pending: 0, approved: 0, outstanding: 0, recovered: 0 };
      for (const key of ["co", "backcharge"]) {
        const group = rows.filter(r => r.app.key === key);
        const vals = await getValues(
          `app:${key}`,
          group.map(r => r.item.id)
        );
        for (const r of group) {
          const values = vals.get(r.item.id) ?? {};
          const n = (field?: string) =>
            field && typeof values[field] === "number"
              ? (values[field] as number)
              : 0;
          const cost = n(r.app.config?.costField);
          const approvedRaw = r.app.config?.approvedField
            ? values[r.app.config.approvedField]
            : null;
          const approved =
            approvedRaw == null || approvedRaw === ""
              ? cost
              : n(r.app.config?.approvedField);
          if (key === "co") {
            if (["Approved", "Billed"].includes(r.state.name))
              out.approved += approved;
            else if (r.state.category !== "end") out.pending += cost;
          } else if (r.state.name !== "Withdrawn") {
            const recovered =
              r.state.name === "Recovered"
                ? approved
                : n(r.app.config?.approvedField);
            out.recovered += recovered;
            if (r.state.category !== "end")
              out.outstanding += Math.max(0, cost - recovered);
          }
        }
      }
      return Object.fromEntries(
        Object.entries(out).map(([k, v]) => [k, round(v)])
      ) as typeof out;
    });
  const hours = () =>
    once("hours", async () => {
      if (!moduleIds.length) return [];
      const from = range.from ?? mondayOf(today),
        to = range.to ?? addDays(mondayOf(today), 6);
      const rows = await d
        .select({
          projectId: timeEntries.projectId,
          hours: sql<number>`sum(${timeEntries.hours})`,
        })
        .from(timeEntries)
        .where(
          and(
            inArray(timeEntries.projectId, moduleIds),
            gte(timeEntries.entryDate, from),
            lte(timeEntries.entryDate, to)
          )
        )
        .groupBy(timeEntries.projectId);
      return rows.map(r => ({
        label: jobLabel(r.projectId),
        value: round(Number(r.hours)),
      }));
    });
  const drawings = () =>
    once("drawings", async () =>
      moduleIds.length
        ? (
            await d
              .select({
                id: drawingSheets.id,
                projectId: drawingSheets.projectId,
                sheet: drawingSheets.sheetNumber,
                title: drawingSheets.title,
                status: drawingSheets.status,
                sentDate: drawingSheets.sentDate,
              })
              .from(drawingSheets)
              .where(
                and(
                  inArray(drawingSheets.projectId, moduleIds),
                  inArray(drawingSheets.status, ["REV", "RR"])
                )
              )
          )
            .filter(r => inDashboardRange(r.sentDate, range))
            .map(r => ({ ...r, job: jobLabel(r.projectId) }))
        : []
    );
  const approvalCounts = () =>
    once("approvals", async () => {
      if (!moduleAccess || !projectIds.length)
        return [
          { label: "Time", value: 0 },
          { label: "Expenses", value: 0 },
          { label: "Daily reports", value: 0 },
        ];
      // Reuse the exact permission and required-approver logic of the real approval queues.
      const callerCtx = ctx as TrpcContext;
      const [t, e, dr] = await Promise.all([
        (await import("../routers/time")).timeRouter
          .createCaller(callerCtx)
          .approvals({ state: "submitted" }),
        (await import("../routers/expenses")).expensesRouter
          .createCaller(callerCtx)
          .approvals(),
        (await import("../routers/dailyReports")).dailyReportsRouter
          .createCaller(callerCtx)
          .pending(),
      ]);
      const matches = (pid: number, day: string) =>
        projectIds.includes(pid) && inDashboardRange(day, range);
      return [
        {
          label: "Time",
          value: t.filter(r => r.canDecide && matches(r.projectId, r.entryDate))
            .length,
        },
        {
          label: "Expenses",
          value: e.filter(r => matches(r.e.projectId, r.e.expenseDate)).length,
        },
        {
          label: "Daily reports",
          value: dr.filter(r => matches(r.projectId, r.reportDate)).length,
        },
      ];
    });
  async function builtin(key: BuiltinKey): Promise<WidgetData> {
    if (BUILTIN_WIDGETS[key].financial && !finIds.length)
      throw new Error("Requires financial access");
    if (!moduleAccess && !["rfiAging", "delayNotices"].includes(key))
      throw new Error("Requires job-module access");
    switch (key) {
      case "tons":
        return once("tons", async () => ({
          kind: "tons" as const,
          points: await tonsCurve(moduleIds, today, range),
        }));
      case "deliveries":
        return table(
          [
            { key: "job", label: "Job" },
            { key: "loadNumber", label: "Load" },
            { key: "fabricator", label: "Fabricator" },
            { key: "needDate", label: "Needed", unit: "date" },
            { key: "risk", label: "Status" },
          ],
          await riskyDeliveries()
        );
      case "rfiAging":
        return series(
          agingBuckets(
            (await logs())
              .filter(r => r.app.key === "rfi" && r.state.category !== "end")
              .map(r => civilDay(r.item.createdAt)),
            today
          )
        );
      case "changeOrders": {
        const m = await money();
        return series(
          [
            { label: "Pending", value: m.pending },
            { label: "Approved", value: m.approved },
          ],
          "money"
        );
      }
      case "backcharges": {
        const m = await money();
        return series(
          [
            { label: "Outstanding", value: m.outstanding },
            { label: "Recovered", value: m.recovered },
          ],
          "money"
        );
      }
      case "crewHours":
        return series(await hours(), "hours");
      case "approvals":
        return series(await approvalCounts());
      case "drawings":
        return table(
          [
            { key: "job", label: "Job" },
            { key: "sheet", label: "Sheet" },
            { key: "title", label: "Title" },
            { key: "status", label: "Status" },
            { key: "sentDate", label: "Sent", unit: "date" },
          ],
          await drawings()
        );
      case "delayNotices": {
        const cutoff = Date.now() + 7 * 86_400_000;
        const rows = (await logs())
          .filter(
            r =>
              r.app.key === "delay" &&
              r.state.category !== "end" &&
              r.item.slaDueAt &&
              r.item.slaDueAt.getTime() <= cutoff
          )
          .map(r => ({
            job: jobLabel(r.item.projectId),
            label: itemLabel(r.app, r.item),
            title: r.item.title,
            deadline: r.item.slaDueAt,
            status:
              r.item.slaDueAt && r.item.slaDueAt.getTime() <= Date.now()
                ? "Overdue"
                : "Due soon",
          }))
          .sort(
            (a, b) =>
              (a.deadline?.getTime() ?? 0) - (b.deadline?.getTime() ?? 0)
          );
        return table(
          [
            { key: "job", label: "Job" },
            { key: "label", label: "Notice" },
            { key: "title", label: "Title" },
            { key: "deadline", label: "Notice deadline", unit: "datetime" },
            { key: "status", label: "Status" },
          ],
          rows
        );
      }
      case "milestones":
      case "delayedTasks": {
        const rows = moduleIds.length
          ? await d
              .select({
                id: tasks.id,
                projectId: tasks.projectId,
                name: tasks.name,
                finishDate: tasks.finishDate,
                projectedFinish: tasks.projectedFinish,
                health: tasks.scheduleHealth,
                percentComplete: tasks.percentComplete,
              })
              .from(tasks)
              .where(
                and(
                  inArray(tasks.projectId, moduleIds),
                  eq(tasks.isSummary, false),
                  key === "milestones"
                    ? eq(tasks.kind, "milestone")
                    : inArray(tasks.scheduleHealth, [
                        "delayed",
                        "at_risk",
                        "blocked",
                      ])
                )
              )
              .orderBy(tasks.finishDate)
          : [];
        const window =
          key === "milestones"
            ? { from: range.from ?? today, to: range.to ?? addDays(today, 30) }
            : range;
        return table(
          [
            { key: "job", label: "Job" },
            { key: "name", label: "Work" },
            { key: "finishDate", label: "Planned finish", unit: "date" },
            { key: "health", label: "Status" },
            { key: "percentComplete", label: "Complete", unit: "percent" },
          ],
          rows
            .filter(
              r =>
                r.percentComplete < 100 &&
                inDashboardRange(r.finishDate, window)
            )
            .map(r => ({ ...r, job: jobLabel(r.projectId) }))
        );
      }
    }
  }
  async function measure(key: MeasureKey): Promise<number> {
    if (["pendingCo", "outstandingBackcharges"].includes(key) && !finIds.length)
      throw new Error("Requires financial access");
    if (!moduleAccess && key !== "openRfis")
      throw new Error("Requires job-module access");
    switch (key) {
      case "openRfis":
        return (await logs()).filter(
          r => r.app.key === "rfi" && r.state.category !== "end"
        ).length;
      case "lateLoads":
        return (await riskyDeliveries()).filter(r => r.risk === "late").length;
      case "pendingCo":
        return (await money()).pending;
      case "outstandingBackcharges":
        return (await money()).outstanding;
      case "crewHours":
        return round((await hours()).reduce((sum, r) => sum + r.value, 0));
      case "myApprovals":
        return (await approvalCounts()).reduce((sum, r) => sum + r.value, 0);
      case "drawingsReview":
        return (await drawings()).length;
      case "tonsThisWeek":
        return once("weekTons", async () => {
          if (!moduleIds.length) return 0;
          const [row] = await d
            .select({
              tons: sql<number>`coalesce(sum(${dailyReportProgress.tons}),0)`,
            })
            .from(dailyReportProgress)
            .innerJoin(
              dailyReports,
              eq(dailyReports.id, dailyReportProgress.reportId)
            )
            .where(
              and(
                inArray(dailyReportProgress.projectId, moduleIds),
                eq(dailyReports.status, "approved"),
                gte(
                  dailyReportProgress.reportDate,
                  range.from ?? mondayOf(today)
                ),
                lte(
                  dailyReportProgress.reportDate,
                  range.to ?? addDays(mondayOf(today), 6)
                )
              )
            );
          return round(Number(row?.tons ?? 0));
        });
    }
  }
  async function render(
    w: DashboardWidget,
    report: WidgetReport | null
  ): Promise<RenderedDashboardWidget> {
    const out: RenderedDashboardWidget = {
      ...w,
      report: null,
      result: null,
      data: null,
      error: null,
    };
    try {
      if (w.type === "note") return out;
      if (w.type === "builtin") {
        const key = w.config?.key as BuiltinKey;
        if (!(key in BUILTIN_WIDGETS)) throw new Error("Widget unavailable");
        out.data = await builtin(key);
        return out;
      }
      if (w.type === "kpi") {
        const config = kpiConfigSchema.parse(w.config);
        let value: number | null = null;
        let unit: "number" | "money" | "tons" | "hours" | "percent" = "number";
        if (config.measure) {
          value = await measure(config.measure);
          unit = KPI_MEASURES[config.measure].unit;
        } else {
          if (!report) throw new Error("Report unavailable");
          // Force a single aggregate metric rather than summing grouped averages.
          const result = await runReport(
            s,
            { ...report.config, output: "kpi", groupBy: undefined },
            reportParams(report)
          );
          const kpi = result as typeof result & {
            kpi?: { value: number | null };
          };
          value = kpi.kpi?.value ?? result.series?.[0]?.value ?? null;
          const column =
            result.metricColumn ??
            result.columns.find(c => c.key === report.config.metric?.field);
          if (
            column?.financial &&
            !finIds.length &&
            !(report.config.source === "bids" && can(s, "bid.manage", null))
          )
            throw new Error("Requires financial access");
          unit =
            column?.type === "currency"
              ? "money"
              : column?.type === "percent"
                ? "percent"
                : "number";
          out.report = report;
        }
        out.data = {
          kind: "kpi",
          value,
          unit,
          target: config.target,
          status: kpiStatus(
            value,
            config.target,
            config.higherIsBetter,
            config.amberPct
          ),
        };
        return out;
      }
      if (!report) throw new Error("Report unavailable");
      out.report = report;
      out.result = await runReport(
        s,
        { ...report.config, limit: Math.min(report.config.limit ?? 50, 200) },
        reportParams(report)
      );
    } catch (e) {
      out.error = e instanceof Error ? e.message : "Widget could not load";
    }
    return out;
  }
  return {
    render,
    params,
    filters: { ...filters, projectIds },
    today,
    jobs,
    financialProjectCount: finIds.length,
  };
}
