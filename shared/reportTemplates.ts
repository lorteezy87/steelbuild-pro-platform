import type { ReportConfig } from "../drizzle/schema";
import { REPORT_SOURCES, type SourceKey } from "./reports";

export type ReportTemplate = {
  key: string;
  version: number;
  name: string;
  description: string;
  config: ReportConfig;
};
const table = (
  source: SourceKey,
  changes: Partial<ReportConfig> = {}
): ReportConfig => ({
  source,
  columns: [...REPORT_SOURCES[source].defaultColumns],
  filters: [],
  output: "table",
  limit: 15000,
  dateBucket: "week",
  ...changes,
});
const template = (
  key: string,
  name: string,
  description: string,
  config: ReportConfig
): ReportTemplate => ({
  key,
  version: 1,
  name,
  description,
  config: { ...config, templateKey: key },
});
export const REPORT_TEMPLATES: ReportTemplate[] = [
  template(
    "weekly-job-status",
    "Weekly job status",
    "A weekly huddle register: progress, schedule and cost health, PM and projected completion.",
    table("jobs", { params: { askJob: true } })
  ),
  {
    ...template(
      "tons-by-week-plan",
      "Tons erected by week vs plan",
      "Weekly plan vs actual: planned sequence tons distributed over job-calendar working days; actual tons from approved daily progress by report date, not planned start or lifetime sequence actuals. Weeks start Monday; future actuals are unavailable.",
      table("weeklyTons", {
        output: "line",
        groupBy: "week",
        seriesBy: "measure",
        metric: { field: "tons", agg: "sum" },
        params: { askJob: true, askRange: true, dateField: "week" },
      })
    ),
    version: 2,
  },
  template(
    "delivery-on-time",
    "Delivery performance by fabricator",
    "Average on-time percentage of received loads, measured against need-on-site date. Unreceived loads do not enter the percentage.",
    table("deliveries", {
      output: "bar",
      columns: ["fabricator", "onTimePct"],
      groupBy: "fabricator",
      metric: { field: "onTimePct", agg: "avg" },
      filters: [{ field: "receivedDate", op: "notempty", value: null }],
      params: { askJob: true, askRange: true, dateField: "receivedDate" },
    })
  ),
  template(
    "late-deliveries",
    "Late/at-risk deliveries",
    "Loads currently late or at risk, with need, promise and receipt dates for escalation.",
    table("deliveries", {
      filters: [{ field: "risk", op: "in", value: ["late", "at_risk"] }],
      params: { askJob: true },
    })
  ),
  template(
    "rfi-aging",
    "Open RFIs aging",
    "Open requests for information, oldest first, with responsibility and SLA status.",
    table("logs", {
      appKey: "rfi",
      filters: [{ field: "stateCategory", op: "ne", value: "end" }],
      sort: [{ field: "ageDays", dir: "desc" }],
      params: { askJob: true },
    })
  ),
  template(
    "submittal-log",
    "Submittal log",
    "Submittal register with reviewer, dates, age and SLA status.",
    table("logs", {
      appKey: "submittal",
      params: { askJob: true, askRange: true, dateField: "createdDate" },
    })
  ),
  template(
    "change-order-log",
    "Change order log",
    "Requested and approved change amounts grouped by job; financial columns remain permission-masked.",
    table("logs", {
      appKey: "co",
      columns: [
        "projectCode",
        "label",
        "title",
        "state",
        "costImpact",
        "approvedAmount",
        "dueDate",
      ],
      groupBy: "projectCode",
      subtotals: true,
      params: { askJob: true },
    })
  ),
  template(
    "delay-compliance",
    "Delay notice compliance",
    "Delay notices with SLA and the first Notice Sent transition, checked against the job notice window. Missing event/notice evidence is not treated as compliant.",
    table("logs", {
      appKey: "delay",
      columns: [
        "projectCode",
        "label",
        "title",
        "state",
        "responsibleParty",
        "noticeDate",
        "noticeCompliant",
        "slaStatus",
        "ageDays",
      ],
      params: { askJob: true },
    })
  ),
  template(
    "backcharge-recovery",
    "Backcharge recovery",
    "Documented, recovered and outstanding backcharges by job.",
    table("logs", {
      appKey: "backcharge",
      columns: [
        "projectCode",
        "label",
        "title",
        "state",
        "costImpact",
        "recoveredAmount",
        "outstandingAmount",
      ],
      groupBy: "projectCode",
      subtotals: true,
      params: { askJob: true },
    })
  ),
  template(
    "crew-hours-cost",
    "Crew hours and labor cost by job/week",
    "Approved daily crew lines subtotaled by job and week, with straight time, overtime and labor cost. Rate-based cost uses the current person/craft rate.",
    table("crew", {
      groupBy: "projectCode",
      seriesBy: "reportDate",
      subtotals: true,
      filters: [{ field: "status", op: "eq", value: "approved" }],
      sort: [{ field: "projectCode", dir: "asc" }],
      params: { askJob: true, askRange: true },
    })
  ),
  template(
    "equipment-hours",
    "Equipment hours (operating vs standby)",
    "Approved daily equipment lines with separate operating and standby hours, grouped by unit.",
    table("equipment", {
      groupBy: "equipmentName",
      subtotals: true,
      filters: [{ field: "status", op: "eq", value: "approved" }],
      params: { askJob: true, askRange: true },
    })
  ),
  template(
    "timesheet-person",
    "Timesheet summary by person",
    "Hours, cost and billing by person, with subtotal and grand-total rows.",
    table("time", {
      columns: [
        "userName",
        "entryDate",
        "projectCode",
        "timeCode",
        "hours",
        "costAmount",
        "billAmount",
        "state",
      ],
      groupBy: "userName",
      subtotals: true,
      params: { askJob: true, askRange: true },
    })
  ),
  template(
    "expenses-code",
    "Expenses by code",
    "Expenses grouped by cost code, retaining user, job and approval state.",
    table("expenses", {
      groupBy: "expenseCode",
      subtotals: true,
      params: { askJob: true, askRange: true },
    })
  ),
  template(
    "job-cost-margin",
    "Job cost vs budget and margin",
    "Budget, actual cost and variance; margin is contract value less actual cost divided by contract value, not forecast margin.",
    table("jobs", {
      columns: [
        "code",
        "name",
        "budget",
        "actualCost",
        "budgetVariance",
        "contractValue",
        "margin",
        "costHealth",
      ],
      params: { askJob: true },
    })
  ),
  template(
    "bid-pipeline",
    "Bid pipeline and win rate",
    "Pipeline stage, estimated value and aggregate win rate (won ÷ decided). Awarded/converted bids score 100%; lost bids 0%; undecided and no-bid opportunities are excluded.",
    table("bids", {
      groupBy: "state",
      subtotals: true,
      metric: { field: "winRate", agg: "avg" },
      params: { askRange: true, dateField: "createdDate" },
    })
  ),
  template(
    "drawing-register",
    "Drawing register status",
    "Latest revision of every sheet, its set, sheet-prefix discipline, issued revision and review/approval dates.",
    table("drawings", {
      filters: [{ field: "isLatest", op: "eq", value: true }],
      groupBy: "projectCode",
      params: { askJob: true },
    })
  ),
];
