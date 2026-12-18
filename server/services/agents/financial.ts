import { THRESHOLDS } from "../../../shared/agentRules";
import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import {
  payApps,
  projects,
  sovLines,
  timeEntries,
  wfApps,
  wfItems,
} from "../../../drizzle/schema";
import { addDays, fmtDay, type AgentFinding } from "../../../shared/agents";
import { jobLabel, type AgentContext } from "./types";

/** From this day of the month, a job with a schedule of values and no application for the month is flagged. */
export const PAY_APP_FROM_DAY = THRESHOLDS.PAY_APP_FROM_DAY.def;
/** The day applications are commonly due to the GC. Used as the need-by date. */
export const PAY_APP_DUE_DAY = THRESHOLDS.PAY_APP_DUE_DAY.def;
/** Change orders open longer than this count toward exposure. */
export const CO_OPEN_DAYS = THRESHOLDS.CO_OPEN_DAYS.def;
/** Approved T&M time older than this and not invoiced. */
export const UNBILLED_DAYS = THRESHOLDS.UNBILLED_DAYS.def;

export const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const lastOfMonth = (day: string) => {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/**
 * Financial agent. Every finding is marked financial: only people who may see the job's money see it.
 * - over_budget: the cost forecast is over budget.
 * - pay_app: past the 20th, the job bills on a schedule of values and has no application for this month.
 * - pay_app_draft: an application whose period has ended is still a draft.
 * - change_orders: change orders open more than two weeks with cost on them.
 * - unbilled: approved T&M hours more than two weeks old, not invoiced.
 */
export async function financialAgent(c: AgentContext): Promise<AgentFinding[]> {
  const { d, today, jobs } = c;
  if (!jobs.length) return [];
  const jobIds = jobs.map(j => j.id);
  const byId = new Map(jobs.map(j => [j.id, j]));
  const out: AgentFinding[] = [];
  const fin = {
    financial: true,
    viewPriv: "project.financials",
    decidePriv: "project.financials",
  } as const;

  const money_ = await d
    .select({
      id: projects.id,
      budget: projects.budget,
      projectedCost: projects.projectedCost,
      costHealth: projects.costHealth,
      contractType: projects.contractType,
      percentComplete: projects.percentComplete,
    })
    .from(projects)
    .where(inArray(projects.id, jobIds));
  for (const p of money_) {
    const job = byId.get(p.id)!;
    if (p.budget > 0 && p.projectedCost != null && p.projectedCost > p.budget) {
      const over = p.projectedCost - p.budget;
      const pct = (over / p.budget) * 100;
      out.push({
        rule: "over_budget",
        subject: `p${p.id}`,
        projectId: p.id,
        severity: pct > c.t.OVER_BUDGET_HIGH_PCT ? "high" : "medium",
        title: `Forecast ${money(over)} over budget (${pct.toFixed(1)}%)`,
        detail: `Budget ${money(p.budget)}, forecast ${money(p.projectedCost)}`,
        why:
          `${jobLabel(job)} is forecast to cost ${money(p.projectedCost)} against a ${money(p.budget)} budget, ` +
          `${money(over)} over, at ${Math.round(p.percentComplete)}% complete. ` +
          `The forecast is actual cost to date plus the remaining work at the current rate. ` +
          `Check labor productivity and equipment against the estimate, and whether extra work should be a change order.`,
        link: `/jobs/${p.id}/financials`,
        dollars: over,
        ...fin,
      });
    }
  }

  // Pay applications.
  const withSov = new Set(
    (
      await d
        .selectDistinct({ projectId: sovLines.projectId })
        .from(sovLines)
        .where(inArray(sovLines.projectId, jobIds))
    ).map(r => r.projectId)
  );
  const apps = await d
    .select({
      id: payApps.id,
      projectId: payApps.projectId,
      number: payApps.number,
      periodTo: payApps.periodTo,
      status: payApps.status,
    })
    .from(payApps)
    .where(inArray(payApps.projectId, jobIds));
  const monthStart = `${today.slice(0, 8)}01`;
  const dayOfMonth = Number(today.slice(8, 10));
  for (const projectId of withSov) {
    const job = byId.get(projectId)!;
    const own = apps.filter(a => a.projectId === projectId);
    for (const a of own)
      if (a.status === "draft" && a.periodTo < today)
        out.push({
          rule: "pay_app_draft",
          subject: `a${a.id}`,
          projectId,
          severity: a.periodTo < addDays(today, -7) ? "high" : "medium",
          title: `Pay application #${a.number} still a draft`,
          detail: `Period to ${fmtDay(a.periodTo)}`,
          why:
            `Pay application #${a.number} for the period to ${fmtDay(a.periodTo)} is still a draft. ` +
            `Until it is submitted, the work in it is not billed and the payment clock has not started.`,
          link: `/jobs/${projectId}/financials`,
          needBy: today,
          action: job.managerId
            ? {
                type: "notify",
                userIds: [job.managerId],
                title: `${job.code ?? job.name}: pay app #${a.number} not submitted`,
                body: `Pay application #${a.number} (period to ${fmtDay(a.periodTo)}) is still a draft. Finish and submit it.`,
                link: `/jobs/${projectId}/financials`,
                label: "Remind the PM",
              }
            : null,
          ...fin,
        });
    if (
      dayOfMonth >= c.t.PAY_APP_FROM_DAY &&
      !own.some(a => a.periodTo >= monthStart)
    ) {
      const next = Math.max(0, ...own.map(a => a.number)) + 1;
      const due = `${today.slice(0, 8)}${String(c.t.PAY_APP_DUE_DAY).padStart(2, "0")}`;
      out.push({
        rule: "pay_app",
        subject: `p${projectId}:${today.slice(0, 7)}`,
        projectId,
        severity: today >= due ? "high" : "medium",
        title: `No pay application for ${new Date(`${monthStart}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}`,
        detail: `Application #${next}, period to ${fmtDay(lastOfMonth(today))}`,
        why:
          `${jobLabel(job)} bills on a schedule of values and has no application for this month yet. ` +
          `Most GCs want the pencil draft around the ${c.t.PAY_APP_DUE_DAY}th; a late application usually waits a full month to be paid.`,
        link: `/jobs/${projectId}/financials`,
        needBy: today > due ? today : due,
        action: job.managerId
          ? {
              type: "notify",
              userIds: [job.managerId],
              title: `${job.code ?? job.name}: start pay app #${next}`,
              body: `Start pay application #${next} for the period to ${fmtDay(lastOfMonth(today))}.`,
              link: `/jobs/${projectId}/financials`,
              label: "Remind the PM",
            }
          : null,
        ...fin,
      });
    }
  }

  // Change orders open with cost on them.
  const cos = await d
    .select({
      id: wfItems.id,
      projectId: wfItems.projectId,
      number: wfItems.number,
      title: wfItems.title,
      costImpact: wfItems.costImpact,
      createdAt: wfItems.createdAt,
      prefix: wfApps.numberPrefix,
    })
    .from(wfItems)
    .innerJoin(wfApps, eq(wfApps.id, wfItems.appId))
    .where(
      and(
        eq(wfApps.key, "co"),
        inArray(wfItems.projectId, jobIds),
        isNull(wfItems.closedAt)
      )
    );
  const cutoff = new Date(
    Date.parse(`${addDays(today, -c.t.CO_OPEN_DAYS)}T23:59:59Z`)
  );
  const coByJob = new Map<number, typeof cos>();
  for (const x of cos)
    if (x.projectId != null && x.costImpact > 0 && x.createdAt <= cutoff)
      coByJob.set(x.projectId, [...(coByJob.get(x.projectId) ?? []), x]);
  for (const [projectId, rows] of coByJob) {
    const total = rows.reduce((a, r) => a + r.costImpact, 0);
    out.push({
      rule: "change_orders",
      subject: `p${projectId}`,
      projectId,
      severity: total >= c.t.CO_HIGH_DOLLARS ? "high" : "medium",
      title: `${money(total)} in change orders open over ${c.t.CO_OPEN_DAYS} days`,
      detail: `${rows.length} ${rows.length === 1 ? "change order" : "change orders"}`,
      why:
        `These change orders have cost on them and have been open more than ${c.t.CO_OPEN_DAYS} days. ` +
        `Work done ahead of a signed change order is at risk of not being paid:\n` +
        rows
          .map(
            r =>
              `${r.prefix}-${String(r.number).padStart(3, "0")} ${r.title}: ${money(r.costImpact)}`
          )
          .join("\n"),
      link: `/jobs/${projectId}/logs`,
      dollars: total,
      ...fin,
    });
  }

  // Approved T&M time not invoiced.
  const tm = money_.filter(p => p.contractType === "tm").map(p => p.id);
  if (tm.length) {
    const rows = await d
      .select({
        projectId: timeEntries.projectId,
        hours: timeEntries.hours,
        billAmount: timeEntries.billAmount,
        day: timeEntries.entryDate,
      })
      .from(timeEntries)
      .where(
        and(
          inArray(timeEntries.projectId, tm),
          eq(timeEntries.state, "approved"),
          lte(timeEntries.entryDate, addDays(today, -c.t.UNBILLED_DAYS))
        )
      );
    const byJob = new Map<number, typeof rows>();
    for (const r of rows)
      if (r.projectId != null)
        byJob.set(r.projectId, [...(byJob.get(r.projectId) ?? []), r]);
    for (const [projectId, list] of byJob) {
      const amount = list.reduce((a, r) => a + r.billAmount, 0);
      const hours = list.reduce((a, r) => a + r.hours, 0);
      if (amount <= 0) continue;
      const oldest = list.map(r => r.day).sort()[0];
      out.push({
        rule: "unbilled",
        subject: `p${projectId}`,
        projectId,
        severity: amount >= c.t.UNBILLED_HIGH_DOLLARS ? "high" : "medium",
        title: `${money(amount)} of approved T&M time not invoiced`,
        detail: `${hours} h, oldest ${fmtDay(oldest)}`,
        why:
          `${jobLabel(byId.get(projectId)!)} is time and material. ${hours} approved hours worth ${money(amount)} at bill rates, ` +
          `the oldest from ${fmtDay(oldest)}, have not been marked invoiced.`,
        link: `/jobs/${projectId}/financials`,
        dollars: amount,
        ...fin,
      });
    }
  }
  return out;
}
