import { reportNumber } from "@shared/expenseReports";
import { resolveRate } from "./laborRates";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { deliveryRisk } from "@shared/delivery";
import {
  REPORT_SOURCES,
  type ColumnDef,
  type SourceKey,
} from "@shared/reports";
import {
  companies,
  dailyReportProgress,
  dailyReports,
  dailyReportCrew,
  dailyReportEquipment,
  drawingSheets,
  drawingSets,
  drawingRevisions,
  equipment,
  deliveries,
  expenseCodes,
  expenses,
  jobRoles,
  projectCompanies,
  projects,
  taskAssignments,
  tasks,
  timeCodes,
  timeEntries,
  users,
  wfApps,
  wfItems,
  wfEvents,
  wfStates,
  workspaces,
  type ReportConfig,
  type ReportRunParams,
} from "../../drizzle/schema";
import { db } from "../db";
import { effectivePrivileges, type SecurityData } from "../security/access";
import { hasJobModuleAccess } from "../security/guard";
import { getCalendar, orgToday } from "./calendars";
import { deriveWeeklyTons } from "./reports/weeklyTons";
import { getDefs, getValues, type FieldDef } from "./customFields";
import { itemLabel } from "./wf";
import { getSetting } from "../bootstrap";
import { civilDateTime, noticeCompliance } from "./reports/notice";
import {
  aggregateReport,
  applyRunParams,
  validateReportFields,
  type ReportResult,
} from "./reports/aggregation";
export type { ReportResult } from "./reports/aggregation";

type Row = Record<string, unknown> & { _projectId: number | null; _id: number };

const cfType = (f: FieldDef): ColumnDef["type"] =>
  ["number", "decimal"].includes(f.fieldType)
    ? "number"
    : f.fieldType === "currency"
      ? "currency"
      : f.fieldType === "date"
        ? "date"
        : f.fieldType === "boolean"
          ? "boolean"
          : f.fieldType === "select"
            ? "enum"
            : f.fieldType === "formula"
              ? "number"
              : "text";

function cfColumns(defs: FieldDef[]): ColumnDef[] {
  return defs
    .filter(f => f.fieldType !== "richtext")
    .map(f => ({
      key: `cf_${f.key}`,
      label: f.label,
      type: cfType(f),
      financial: f.isFinancial,
      options: f.options
        ? Object.fromEntries(f.options.map(o => [o.value, o.label]))
        : undefined,
    }));
}

function cfEntityType(source: SourceKey, appKey?: string) {
  if (source === "jobs") return "project";
  if (source === "tasks") return "task";
  if (source === "logs" && appKey) return `app:${appKey}`;
  return null;
}

/** Column catalog for one source, including custom fields. */
export async function sourceColumns(
  source: SourceKey,
  appKey?: string
): Promise<ColumnDef[]> {
  const base = REPORT_SOURCES[source]?.columns ?? [];
  const et = cfEntityType(source, appKey);
  if (!et) return base;
  return [...base, ...cfColumns(await getDefs(et))];
}

async function attachCustom(rows: Row[], entityType: string) {
  const defs = await getDefs(entityType);
  if (!defs.length || !rows.length) return;
  const vals = await getValues(
    entityType,
    rows.map(r => r._id)
  );
  for (const r of rows) {
    const v = vals.get(r._id) ?? {};
    for (const f of defs) r[`cf_${f.key}`] = v[f.key] ?? null;
  }
}

function access(s: SecurityData) {
  const cache = new Map<number, Set<string>>();
  const privs = (pid: number) => {
    if (!cache.has(pid))
      cache.set(pid, effectivePrivileges(s, pid) as Set<string>);
    return cache.get(pid)!;
  };
  const visible: number[] = [];
  s.projectWorkspace.forEach((_w, pid) => {
    if (privs(pid).has("project.view")) visible.push(pid);
  });
  return { privs, visible };
}

/** Logs are the only report source included in non-module access tiers. */
export function assertReportSourceAccess(s: SecurityData, source: SourceKey) {
  if (source === "bids" && !effectivePrivileges(s, null).has("bid.manage")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Missing privilege: bid.manage",
    });
  }
  if (source !== "logs" && !hasJobModuleAccess(s)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Your access type only includes Logs and Timesheets",
    });
  }
}

/**
 * Memory guard for the per-entry sources (time, expenses). Summaries use every
 * matching row, so this is far above realistic volume; if it is ever reached the
 * newest entries are kept and the result is flagged "Result capped".
 */
export const SOURCE_LOAD_GUARD = 250_000;
const cappedLoads = new WeakSet<object>();
function guardLoad<T>(raw: T[]): { rows: T[]; capped: boolean } {
  const capped = raw.length > SOURCE_LOAD_GUARD;
  // Selected newest-first for the guard; restore ascending order for display.
  return {
    rows: (capped ? raw.slice(0, SOURCE_LOAD_GUARD) : raw).reverse(),
    capped,
  };
}
function markCapped<T extends object>(rows: T, capped: boolean): T {
  if (capped) cappedLoads.add(rows);
  return rows;
}
export function isLoadCapped(rows: object): boolean {
  return cappedLoads.has(rows);
}

export async function loadRows(
  s: SecurityData,
  source: SourceKey,
  appKey: string | undefined,
  today: string
): Promise<Row[]> {
  assertReportSourceAccess(s, source);
  const d = await db();
  const { privs, visible } = access(s);
  const projRows = visible.length
    ? await d.select().from(projects).where(inArray(projects.id, visible))
    : [];
  const projMap = new Map(projRows.map(p => [p.id, p]));
  const userRows = await d
    .select({ id: users.id, name: users.name, jobRoleId: users.jobRoleId })
    .from(users);
  const uname = new Map(userRows.map(u => [u.id, u.name ?? `User ${u.id}`]));
  const pcode = (pid: number | null) =>
    pid ? (projMap.get(pid)?.code ?? null) : null;
  const pname = (pid: number | null) =>
    pid ? (projMap.get(pid)?.name ?? null) : null;

  switch (source) {
    case "jobs": {
      if (!projRows.length) return [];
      const ws = await d.select().from(workspaces);
      const links = await d
        .select({
          projectId: projectCompanies.projectId,
          role: projectCompanies.role,
          name: companies.name,
        })
        .from(projectCompanies)
        .innerJoin(companies, eq(companies.id, projectCompanies.companyId))
        .where(inArray(projectCompanies.projectId, visible));
      const tons = await d
        .select({
          projectId: tasks.projectId,
          erected: tasks.erectedTons,
          kind: tasks.kind,
        })
        .from(tasks)
        .where(inArray(tasks.projectId, visible));
      const erected = new Map<number, number>();
      for (const t of tons)
        if (t.kind === "sequence")
          erected.set(t.projectId, (erected.get(t.projectId) ?? 0) + t.erected);
      const rows: Row[] = projRows.map(p => ({
        _id: p.id,
        _projectId: p.id,
        id: p.id,
        code: p.code,
        name: p.name,
        state: p.state,
        projectType: p.projectType,
        priority: p.priority,
        managerName: p.managerId ? (uname.get(p.managerId) ?? null) : null,
        workspaceName: ws.find(w => w.id === p.workspaceId)?.name ?? null,
        gcName:
          links.find(l => l.projectId === p.id && l.role === "gc")?.name ??
          null,
        fabricatorName:
          links.find(l => l.projectId === p.id && l.role === "fabricator")
            ?.name ?? null,
        startDate: p.startDate,
        deadline: p.deadline,
        plannedFinish: p.plannedFinish,
        projectedFinish: p.projectedFinish,
        percentComplete: p.percentComplete,
        scheduleHealth: p.scheduleHealth,
        costHealth: p.costHealth,
        contractType: p.contractType,
        contractValue: p.contractValue,
        budget: p.budget,
        actualCost: p.actualCost,
        projectedCost: p.projectedCost,
        plannedValue: p.plannedValue,
        earnedValue: p.earnedValue,
        margin: p.contractValue
          ? ((p.contractValue - p.actualCost) / p.contractValue) * 100
          : null,
        budgetVariance: p.budget - p.actualCost,
        totalTons: p.totalTons,
        erectedTons: Math.round((erected.get(p.id) ?? 0) * 100) / 100,
        totalPieces: p.totalPieces,
      }));
      await attachCustom(rows, "project");
      return rows;
    }
    case "tasks": {
      if (!visible.length) return [];
      const trows = await d
        .select()
        .from(tasks)
        .where(inArray(tasks.projectId, visible));
      const ids = trows.map(t => t.id);
      const asg = ids.length
        ? await d
            .select()
            .from(taskAssignments)
            .where(inArray(taskAssignments.taskId, ids))
        : [];
      const roles = await d.select().from(jobRoles);
      const firms = asg.some(a => a.companyId)
        ? await d
            .select({ id: companies.id, name: companies.name })
            .from(companies)
        : [];
      const names = new Map<number, string[]>();
      for (const a of asg) {
        const n = a.userId
          ? uname.get(a.userId)
          : a.jobRoleId
            ? `[${roles.find(r => r.id === a.jobRoleId)?.name ?? "Role"}]`
            : a.companyId
              ? (firms.find(c => c.id === a.companyId)?.name ?? "Company")
              : null;
        if (!n) continue;
        if (!names.has(a.taskId)) names.set(a.taskId, []);
        names.get(a.taskId)!.push(n);
      }
      const rows: Row[] = trows.map(t => ({
        _id: t.id,
        _projectId: t.projectId,
        id: t.id,
        projectId: t.projectId,
        projectCode: pcode(t.projectId),
        projectName: pname(t.projectId),
        wbs: t.wbs,
        name: t.name,
        kind: t.isSummary ? "summary" : t.kind,
        status: t.status,
        priority: t.priority,
        assignees: (names.get(t.id) ?? []).join(", ") || null,
        location: t.location,
        startDate: t.startDate,
        finishDate: t.finishDate,
        actualStart: t.actualStart,
        actualFinish: t.actualFinish,
        projectedFinish: t.projectedFinish,
        durationDays: t.durationDays,
        effortHours: t.effortHours,
        percentComplete: t.percentComplete,
        scheduleHealth: t.scheduleHealth,
        isCritical: t.isCritical,
        totalFloat: t.totalFloat,
        plannedTons: t.plannedTons,
        erectedTons: t.erectedTons,
        plannedPieces: t.plannedPieces,
        erectedPieces: t.erectedPieces,
        budgetCost: t.budgetCost,
      }));
      await attachCustom(rows, "task");
      return rows;
    }
    case "time": {
      // Own entries, plus entries on jobs where the user approves time or sees financials.
      const managed = visible.filter(
        pid =>
          privs(pid).has("time.approve") || privs(pid).has("project.financials")
      );
      const cond = managed.length
        ? or(
            eq(timeEntries.userId, s.userId),
            inArray(timeEntries.projectId, managed)
          )
        : eq(timeEntries.userId, s.userId);
      const { rows, capped } = guardLoad(
        await d
          .select({ e: timeEntries, task: tasks.name, code: timeCodes.name })
          .from(timeEntries)
          .leftJoin(tasks, eq(tasks.id, timeEntries.taskId))
          .leftJoin(timeCodes, eq(timeCodes.id, timeEntries.timeCodeId))
          .where(cond)
          .orderBy(desc(timeEntries.entryDate), desc(timeEntries.id))
          .limit(SOURCE_LOAD_GUARD + 1)
      );
      const roles = await d.select().from(jobRoles);
      const userRole = new Map(
        userRows.map(u => [
          u.id,
          roles.find(r => r.id === u.jobRoleId)?.name ?? null,
        ])
      );
      const projAll = await d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects);
      const pm = new Map(projAll.map(p => [p.id, p]));
      return markCapped(
        rows.map(r => ({
          _id: r.e.id,
          _projectId: r.e.projectId,
          _own: r.e.userId === s.userId,
          id: r.e.id,
          entryDate: r.e.entryDate,
          userName: uname.get(r.e.userId) ?? null,
          jobRole: userRole.get(r.e.userId) ?? null,
          projectCode: pm.get(r.e.projectId)?.code ?? null,
          projectName: pm.get(r.e.projectId)?.name ?? null,
          taskName: r.task,
          timeCode: r.code,
          hours: r.e.hours,
          state: r.e.state,
          source: r.e.source,
          costAmount: r.e.costAmount,
          billAmount: r.e.billAmount,
          notes: r.e.notes,
        })),
        capped
      );
    }
    case "expenses": {
      const managed = visible.filter(
        pid =>
          privs(pid).has("expense.approve") ||
          privs(pid).has("project.financials")
      );
      const cond = managed.length
        ? or(
            eq(expenses.userId, s.userId),
            inArray(expenses.projectId, managed)
          )
        : eq(expenses.userId, s.userId);
      const { rows, capped } = guardLoad(
        await d
          .select({ e: expenses, code: expenseCodes.name })
          .from(expenses)
          .leftJoin(expenseCodes, eq(expenseCodes.id, expenses.expenseCodeId))
          .where(cond)
          .orderBy(desc(expenses.expenseDate), desc(expenses.id))
          .limit(SOURCE_LOAD_GUARD + 1)
      );
      const projAll = await d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects);
      const pm = new Map(projAll.map(p => [p.id, p]));
      return markCapped(
        rows.map(r => ({
          _id: r.e.id,
          _projectId: r.e.projectId,
          _own: r.e.userId === s.userId,
          id: r.e.id,
          expenseDate: r.e.expenseDate,
          userName: uname.get(r.e.userId) ?? null,
          projectCode: pm.get(r.e.projectId)?.code ?? null,
          projectName: pm.get(r.e.projectId)?.name ?? null,
          expenseCode: r.code,
          vendor: r.e.vendor,
          description: r.e.description,
          amount: r.e.amount,
          billable: r.e.billable,
          state: r.e.state,
          paidWith: r.e.paidWith,
          expenseReport: r.e.reportId ? reportNumber(r.e.reportId) : null,
        })),
        capped
      );
    }
    case "logs": {
      if (!appKey) return [];
      const [app] = await d
        .select()
        .from(wfApps)
        .where(eq(wfApps.key, appKey))
        .limit(1);
      if (!app) return [];
      let cond;
      if (app.scope === "global") {
        const globalPrivs = effectivePrivileges(s, null) as Set<string>;
        if (!globalPrivs.has("bid.manage")) return [];
        cond = eq(wfItems.appId, app.id);
      } else {
        const ok = visible.filter(pid => privs(pid).has("log.view"));
        if (!ok.length) return [];
        cond = and(eq(wfItems.appId, app.id), inArray(wfItems.projectId, ok));
      }
      const rows = await d
        .select({
          i: wfItems,
          state: wfStates.name,
          category: wfStates.category,
        })
        .from(wfItems)
        .innerJoin(wfStates, eq(wfStates.id, wfItems.stateId))
        .where(cond);
      const now = Date.parse(`${today}T12:00:00Z`);
      const out: Row[] = rows.map(r => {
        const created =
          r.i.createdAt instanceof Date
            ? r.i.createdAt
            : new Date(r.i.createdAt);
        const end =
          r.category === "end" && r.i.closedAt
            ? new Date(r.i.closedAt).getTime()
            : now;
        return {
          _id: r.i.id,
          _projectId: r.i.projectId,
          id: r.i.id,
          label: itemLabel(app, r.i),
          title: r.i.title,
          projectCode: pcode(r.i.projectId),
          projectName: pname(r.i.projectId),
          state: r.state,
          stateCategory: r.category,
          priority: r.i.priority,
          assigneeName: r.i.assigneeId
            ? (uname.get(r.i.assigneeId) ?? null)
            : null,
          responsibleParty: r.i.responsibleParty,
          dueDate: r.i.dueDate,
          createdDate: created.toISOString().slice(0, 10),
          ageDays: Math.max(
            0,
            Math.floor((end - created.getTime()) / 86_400_000)
          ),
          slaStatus: r.category === "end" ? "ok" : r.i.slaStatus,
          costImpact: r.i.costImpact,
          scheduleImpactDays: r.i.scheduleImpactDays,
          score: r.i.score,
        };
      });
      await attachCustom(out, `app:${app.key}`);
      const events =
        app.key === "delay" && rows.length
          ? await d
              .select()
              .from(wfEvents)
              .where(
                inArray(
                  wfEvents.itemId,
                  rows.map(r => r.i.id)
                )
              )
          : [];
      const states =
        app.key === "delay"
          ? await d.select().from(wfStates).where(eq(wfStates.appId, app.id))
          : [];
      const org =
        app.key === "delay"
          ? await getSetting<{ timezone?: string }>("org", {})
          : {};
      const timezone = org.timezone || "America/Phoenix";
      const noticeState = states.find(st => st.name === "Notice Sent");
      for (const r of out) {
        r.approvedAmount = app.config?.approvedField
          ? (r[`cf_${app.config.approvedField}`] ?? null)
          : null;
        r.recoveredAmount =
          r.cf_recovered_amount ?? (r.state === "Recovered" ? r.costImpact : 0);
        r.outstandingAmount =
          Number(r.costImpact ?? 0) - Number(r.recoveredAmount ?? 0);
        const notice = events
          .filter(e => e.itemId === r.id && e.toStateId === noticeState?.id)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
        r.noticeDate = notice
          ? (civilDateTime(notice.createdAt, timezone)?.slice(0, 10) ?? null)
          : null;
        const hours = r._projectId
          ? (projMap.get(r._projectId)?.noticeHours ?? 72)
          : 72;
        r.noticeCompliant = noticeCompliance(
          notice?.createdAt,
          r.cf_event_date,
          r.cf_event_time,
          hours,
          timezone
        );
      }
      return out;
    }
    case "deliveries": {
      if (!visible.length) return [];
      const rows = await d
        .select({ dl: deliveries, seq: tasks.name, fab: companies.name })
        .from(deliveries)
        .leftJoin(tasks, eq(tasks.id, deliveries.sequenceTaskId))
        .leftJoin(companies, eq(companies.id, deliveries.fabricatorCompanyId))
        .where(inArray(deliveries.projectId, visible));
      return rows.map(r => ({
        _id: r.dl.id,
        _projectId: r.dl.projectId,
        id: r.dl.id,
        projectCode: pcode(r.dl.projectId),
        projectName: pname(r.dl.projectId),
        loadNumber: r.dl.loadNumber,
        sequence: r.seq,
        fabricator: r.fab,
        needDate: r.dl.needDate,
        promisedDate: r.dl.promisedDate,
        shippedDate: r.dl.shippedDate,
        receivedDate: r.dl.receivedDate,
        tons: r.dl.tons,
        pieces: r.dl.pieces,
        ticketNumber: r.dl.ticketNumber,
        status: r.dl.status,
        risk: deliveryRisk(r.dl, today),
        onTimePct:
          r.dl.receivedDate && r.dl.needDate
            ? r.dl.receivedDate <= r.dl.needDate
              ? 100
              : 0
            : null,
      }));
    }
    case "weeklyTons": {
      if (!visible.length) return [];
      const seqs = await d
        .select()
        .from(tasks)
        .where(
          and(
            inArray(tasks.projectId, visible),
            eq(tasks.kind, "sequence"),
            eq(tasks.isSummary, false)
          )
        );
      const progress = await d
        .select({ p: dailyReportProgress, status: dailyReports.status })
        .from(dailyReportProgress)
        .innerJoin(
          dailyReports,
          eq(dailyReports.id, dailyReportProgress.reportId)
        )
        .where(
          and(
            inArray(dailyReportProgress.projectId, visible),
            eq(dailyReports.status, "approved")
          )
        );
      const calendars = new Map(
        await Promise.all(
          projRows.map(
            async p => [p.id, await getCalendar(p.calendarId)] as const
          )
        )
      );
      const weeks = deriveWeeklyTons(
        seqs,
        progress.map(({ p, status }) => ({ ...p, status })),
        calendars,
        today
      );
      return weeks.flatMap((w, i) =>
        (["planned", "actual"] as const).map((measure, j) => ({
          _id: i * 2 + j,
          _projectId: w.projectId,
          projectCode: pcode(w.projectId),
          projectName: pname(w.projectId),
          week: w.week,
          measure,
          tons: measure === "planned" ? w.plannedTons : w.actualTons,
          cumulativeTons:
            measure === "planned" ? w.cumulativePlanned : w.cumulativeActual,
        }))
      );
    }
    case "progress": {
      if (!visible.length) return [];
      const rows = await d
        .select({ p: dailyReportProgress, seq: tasks.name })
        .from(dailyReportProgress)
        .innerJoin(
          dailyReports,
          eq(dailyReports.id, dailyReportProgress.reportId)
        )
        .leftJoin(tasks, eq(tasks.id, dailyReportProgress.taskId))
        .where(
          and(
            inArray(dailyReportProgress.projectId, visible),
            eq(dailyReports.status, "approved")
          )
        );
      return rows.map(r => ({
        _id: r.p.id,
        _projectId: r.p.projectId,
        id: r.p.id,
        reportDate: r.p.reportDate,
        projectCode: pcode(r.p.projectId),
        projectName: pname(r.p.projectId),
        sequence: r.seq,
        tons: r.p.tons,
        pieces: r.p.pieces,
        note: r.p.note,
      }));
    }
    case "drawings": {
      if (!visible.length) return [];
      const sheets = await d
        .select({ sheet: drawingSheets, setName: drawingSets.name })
        .from(drawingSheets)
        .leftJoin(drawingSets, eq(drawingSets.id, drawingSheets.setId))
        .where(inArray(drawingSheets.projectId, visible));
      const revisions = sheets.length
        ? await d
            .select()
            .from(drawingRevisions)
            .where(
              inArray(
                drawingRevisions.sheetId,
                sheets.map(r => r.sheet.id)
              )
            )
        : [];
      return sheets.flatMap(({ sheet, setName }) => {
        const revs = revisions
          .filter(r => r.sheetId === sheet.id)
          .sort((a, b) => b.number - a.number);
        return (revs.length ? revs : [null]).map(rev => ({
          _id: sheet.id,
          _projectId: sheet.projectId,
          id: sheet.id,
          projectCode: pcode(sheet.projectId),
          projectName: pname(sheet.projectId),
          sheetNumber: sheet.sheetNumber,
          title: sheet.title,
          setName,
          discipline:
            /^[A-Za-z]+/.exec(sheet.sheetNumber)?.[0]?.toUpperCase() ??
            "Unspecified",
          currentRev: sheet.currentRev,
          revision: rev?.number ?? null,
          isLatest: !rev || rev.number === revs[0].number,
          reviewStatus: sheet.status,
          approvalStatus: rev?.state ?? null,
          ballInCourt: sheet.ballInCourt,
          sentDate: sheet.sentDate,
          returnedDate: sheet.returnedDate,
          revDate: rev?.revDate ?? null,
          issuedAt: rev?.issuedAt ?? null,
          ageDays: sheet.sentDate
            ? Math.max(
                0,
                Math.floor(
                  (Date.parse(`${sheet.returnedDate ?? today}T00:00:00Z`) -
                    Date.parse(`${sheet.sentDate}T00:00:00Z`)) /
                    86400000
                )
              )
            : null,
          _revision: rev?.number ?? null,
        }));
      });
    }
    case "crew": {
      if (!visible.length) return [];
      const lines = await d
        .select({
          line: dailyReportCrew,
          report: dailyReports,
          person: users,
          craft: jobRoles.name,
          roleRate: jobRoles.costRate,
          taskName: tasks.name,
        })
        .from(dailyReportCrew)
        .innerJoin(dailyReports, eq(dailyReports.id, dailyReportCrew.reportId))
        .leftJoin(users, eq(users.id, dailyReportCrew.userId))
        .leftJoin(jobRoles, eq(jobRoles.id, dailyReportCrew.jobRoleId))
        .leftJoin(tasks, eq(tasks.id, dailyReportCrew.taskId))
        .where(inArray(dailyReports.projectId, visible));
      const roles = await d.select().from(jobRoles);
      const codes = await d.select().from(timeCodes);
      const st =
        codes.find(c => c.name.toLowerCase() === "regular")?.multiplier ?? 1;
      const ot =
        codes.find(c => c.name.toLowerCase().startsWith("overtime"))
          ?.multiplier ?? st;
      const role = (id: number | null | undefined) =>
        id ? roles.find(r => r.id === id) : undefined;
      // Approved reports: the cost actually posted to time entries, which is what Financials sums.
      const approvedIds = [
        ...new Set(
          lines
            .filter(l => l.report.status === "approved")
            .map(l => l.report.id)
        ),
      ];
      const posted = approvedIds.length
        ? await d
            .select({
              reportId: timeEntries.sourceId,
              userId: timeEntries.userId,
              taskId: timeEntries.taskId,
              cost: timeEntries.costAmount,
            })
            .from(timeEntries)
            .where(
              and(
                eq(timeEntries.source, "daily_report"),
                inArray(timeEntries.sourceId, approvedIds)
              )
            )
        : [];
      const key = (
        reportId: number | null,
        userId: number | null,
        taskId: number | null
      ) => `${reportId}:${userId}:${taskId ?? ""}`;
      const postedBy = new Map<string, number>();
      for (const e of posted)
        postedBy.set(
          key(e.reportId, e.userId, e.taskId),
          (postedBy.get(key(e.reportId, e.userId, e.taskId)) ?? 0) + e.cost
        );
      const hoursBy = new Map<string, number>();
      for (const { line, report } of lines)
        hoursBy.set(
          key(report.id, line.userId, line.taskId),
          (hoursBy.get(key(report.id, line.userId, line.taskId)) ?? 0) +
            line.stHours +
            line.otHours
        );
      return lines.map(({ line, report, person, craft, taskName }) => {
        const hours = line.stHours + line.otHours;
        const rate = resolveRate(
          person,
          role(line.jobRoleId),
          role(person?.jobRoleId)
        );
        const k = key(report.id, line.userId, line.taskId);
        const isPosted =
          report.status === "approved" &&
          line.userId != null &&
          postedBy.has(k);
        const share = (hoursBy.get(k) ?? 0) > 0 ? hours / hoursBy.get(k)! : 0;
        const costAmount = isPosted
          ? Math.round(postedBy.get(k)! * share * 100) / 100
          : Math.round(
              (line.stHours * st + line.otHours * ot) * rate.cost * 100
            ) / 100;
        return {
          _id: line.id,
          _projectId: report.projectId,
          id: line.id,
          reportDate: report.reportDate,
          projectCode: pcode(report.projectId),
          projectName: pname(report.projectId),
          workerName: person?.name ?? line.workerName,
          craft: craft ?? role(person?.jobRoleId)?.name ?? null,
          taskName,
          stHours: line.stHours,
          otHours: line.otHours,
          hours,
          costAmount,
          costRate: isPosted
            ? hours > 0
              ? Math.round(
                  (costAmount / (line.stHours + line.otHours * (ot / st))) * 100
                ) / 100
              : null
            : rate.cost || null,
          costBasis: isPosted
            ? costAmount > 0
              ? "Posted"
              : "Posted at $0 — no rate"
            : rate.costSource === "none"
              ? "Estimate — no rate"
              : "Estimate (not approved)",
          status: report.status,
        };
      });
    }
    case "equipment": {
      if (!visible.length) return [];
      const lines = await d
        .select({
          line: dailyReportEquipment,
          report: dailyReports,
          equipmentName: equipment.name,
        })
        .from(dailyReportEquipment)
        .innerJoin(
          dailyReports,
          eq(dailyReports.id, dailyReportEquipment.reportId)
        )
        .innerJoin(
          equipment,
          eq(equipment.id, dailyReportEquipment.equipmentId)
        )
        .where(inArray(dailyReports.projectId, visible));
      return lines.map(({ line, report, equipmentName }) => ({
        _id: line.id,
        _projectId: report.projectId,
        id: line.id,
        reportDate: report.reportDate,
        projectCode: pcode(report.projectId),
        projectName: pname(report.projectId),
        equipmentName,
        operatingHours: line.operatingHours,
        standbyHours: line.standbyHours,
        hours: line.operatingHours + line.standbyHours,
        cost: line.cost,
        status: report.status,
      }));
    }
    case "bids": {
      const rows = await loadRows(s, "logs", "bid", today);
      return rows.map(r => ({
        ...r,
        gcName: r.cf_gc_name ?? null,
        tons: r.cf_est_tons ?? null,
        value: r.costImpact,
        winRate: ["Awarded", "Converted"].includes(String(r.state))
          ? 100
          : r.state === "Lost"
            ? 0
            : null,
      }));
    }
  }
  return [];
}

function maskRows(rows: Row[], cols: ColumnDef[], s: SecurityData) {
  // Catalog eligibility is independent of financial access: rich text and stale
  // custom values must never reach aggregation, REST consumers or exports.
  const allowed = new Set([
    ...cols.map(c => c.key),
    "id",
    "projectId",
    "_id",
    "_projectId",
    "_own",
    "_revision",
  ]);
  for (const r of rows)
    for (const key of Object.keys(r)) if (!allowed.has(key)) delete r[key];
  const fin = cols.filter(c => c.financial).map(c => c.key);
  if (!fin.length || s.isAdmin) return;
  const cache = new Map<number, boolean>();
  for (const r of rows) {
    const pid = r._projectId;
    let ok = false;
    if (pid == null)
      ok = (effectivePrivileges(s, null) as Set<string>).has("bid.manage");
    else {
      if (!cache.has(pid))
        cache.set(
          pid,
          (effectivePrivileges(s, pid) as Set<string>).has("project.financials")
        );
      ok = cache.get(pid)!;
    }
    // People always see the dollar amounts of their own expenses.
    if (!ok && r._own === true && "amount" in r) {
      for (const k of fin) if (k !== "amount") r[k] = null;
      continue;
    }
    if (!ok) for (const k of fin) r[k] = null;
  }
}

/** Rows for a source with financial columns masked per the caller's privileges (used by REST v2). */
export async function loadMaskedRows(
  s: SecurityData,
  source: SourceKey,
  appKey: string | undefined,
  today: string
) {
  const [cols, rows] = await Promise.all([
    sourceColumns(source, appKey),
    loadRows(s, source, appKey, today),
  ]);
  maskRows(rows, cols, s);
  return rows;
}

/** Permission-masked data, including dashboard filters and scheduled run parameters. */
export async function runReport(
  s: SecurityData,
  cfg: ReportConfig,
  params?: ReportRunParams
): Promise<ReportResult> {
  const source = cfg.source as SourceKey;
  if (!REPORT_SOURCES[source]) throw new Error("Unknown report source");
  assertReportSourceAccess(s, source);
  const today = await orgToday();
  const allCols = await sourceColumns(source, cfg.appKey);
  try {
    validateReportFields(cfg, allCols);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof Error ? error.message : "Invalid report fields",
    });
  }
  let rows = await loadRows(s, source, cfg.appKey, today);
  const loadCapped = isLoadCapped(rows);
  maskRows(rows, allCols, s);
  rows = applyRunParams(rows, cfg, allCols, params, access(s).visible);
  const result = aggregateReport(rows, cfg, allCols, today);
  return loadCapped ? { ...result, truncated: true } : result;
}
