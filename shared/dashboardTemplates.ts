import type { ReportConfig } from "../drizzle/schema";
import { z } from "zod";
import {
  dashboardWidgetsSchema,
  type BuiltinKey,
  type MeasureKey,
  type WidgetInput,
} from "./dashboardWidgets";
import { DASHBOARD_WIDGET_CAP } from "./reports";

export type DashboardTemplate = {
  key: string;
  version: number;
  name: string;
  description: string;
  category: string;
  requiresJob?: boolean;
  widgets: WidgetInput[];
  /** Replaces the named fallback slot with a newly-owned private report when report.create permits it. */
  reports?: {
    slotId: string;
    name: string;
    description: string;
    config: ReportConfig;
    asKpi?: boolean;
  }[];
};
const builtin = (
  key: BuiltinKey,
  size: WidgetInput["size"] = "md"
): WidgetInput => ({ id: key, type: "builtin", size, config: { key } });
const kpi = (
  measure: MeasureKey,
  target?: number,
  higherIsBetter = false
): WidgetInput => ({
  id: measure,
  type: "kpi",
  size: "sm",
  config: { measure, target, higherIsBetter, amberPct: 10 },
});
const note = (id: string, text: string): WidgetInput => ({
  id,
  type: "note",
  size: "full",
  title: "Team notes",
  config: { text },
});
export const DASHBOARD_TEMPLATES: readonly DashboardTemplate[] = [
  {
    key: "executive-portfolio",
    version: 1,
    name: "Executive Portfolio",
    category: "Executive",
    description:
      "Portfolio erection progress, delivery risk, outstanding questions and financial exposure.",
    widgets: [
      kpi("openRfis", 0),
      kpi("lateLoads", 0),
      kpi("pendingCo"),
      kpi("tonsThisWeek", undefined, true),
      builtin("tons", "full"),
      builtin("deliveries"),
      builtin("rfiAging"),
      builtin("changeOrders"),
      builtin("milestones"),
    ],
  },
  {
    key: "pm-weekly",
    version: 1,
    name: "PM Weekly",
    category: "Project management",
    requiresJob: true,
    description:
      "A focused weekly control room for one job. Choose the job when creating your copy.",
    widgets: [
      kpi("openRfis", 0),
      kpi("lateLoads", 0),
      kpi("pendingCo"),
      kpi("myApprovals", 0),
      builtin("tons", "full"),
      builtin("deliveries"),
      builtin("rfiAging"),
      builtin("delayNotices"),
      builtin("changeOrders"),
      builtin("milestones"),
      note(
        "weekly-notes",
        "Weekly priorities:\nDecisions needed:\nNext commitments:"
      ),
    ],
  },
  {
    key: "field",
    version: 1,
    name: "Superintendent / Field",
    category: "Field",
    description:
      "Daily erection priorities, crew effort, drawings and upcoming work.",
    widgets: [
      kpi("tonsThisWeek", undefined, true),
      kpi("crewHours", undefined, true),
      kpi("lateLoads", 0),
      kpi("drawingsReview", 0),
      builtin("delayedTasks", "full"),
      builtin("deliveries"),
      builtin("drawings"),
      builtin("milestones"),
      builtin("approvals"),
      note(
        "huddle",
        "Today's huddle:\nAccess / crane constraints:\nCoordination actions:"
      ),
    ],
  },
  {
    key: "fabrication-deliveries",
    version: 1,
    name: "Fabrication & Deliveries",
    category: "Coordination",
    description:
      "Coordinate outside fabricators and detailers, load commitments and erection readiness.",
    widgets: [
      kpi("lateLoads", 0),
      kpi("drawingsReview", 0),
      builtin("deliveries", "full"),
      builtin("drawings"),
      builtin("rfiAging"),
      builtin("tons", "full"),
      note(
        "fabricator-notes",
        "Fabricator commitments:\nDetailer follow-ups:\nLoads needed on site:"
      ),
    ],
  },
  {
    key: "cost-change-orders",
    version: 1,
    name: "Cost & Change Orders",
    category: "Financial",
    description:
      "Pending and approved changes, recovery exposure and labor effort. Dollar values require financial access.",
    widgets: [
      kpi("pendingCo"),
      kpi("outstandingBackcharges"),
      builtin("changeOrders", "full"),
      builtin("backcharges"),
      builtin("crewHours"),
      builtin("approvals"),
      note("cost-notes", "Change-order follow-ups:\nRecovery actions:"),
    ],
  },
  {
    key: "safety-delays",
    version: 1,
    name: "Safety & Delays",
    category: "Field",
    description:
      "Notice-window compliance, blocked work and unresolved RFIs for safe coordination.",
    widgets: [
      kpi("openRfis", 0),
      kpi("lateLoads", 0),
      builtin("delayNotices", "full"),
      builtin("delayedTasks", "full"),
      builtin("rfiAging"),
      builtin("drawings"),
      note(
        "safety-notes",
        "Safety discussion:\nActive hazards / controls:\nDelay notices to send:"
      ),
    ],
  },
  {
    key: "estimating-bids",
    version: 1,
    name: "Estimating / Bids",
    category: "Estimating",
    description:
      "Your bid register and pipeline count, with reminders and approval actions. Bid visibility remains permission-scoped.",
    widgets: [
      note(
        "bid-register",
        "Bid register requires report creation access. Add your estimating priorities here."
      ),
      {
        ...kpi("myApprovals", 0),
        id: "bid-count",
        title: "Estimating actions",
      },
      builtin("approvals"),
      note(
        "bid-notes",
        "Upcoming bid deadlines:\nScope gaps:\nFabricator quotes to follow up:"
      ),
    ],
    reports: [
      {
        slotId: "bid-register",
        name: "Bid register",
        description:
          "Private bid register created from the Estimating / Bids dashboard.",
        config: {
          source: "bids",
          columns: ["label", "title", "state", "dueDate"],
          filters: [],
          output: "table",
          sort: [{ field: "dueDate", dir: "asc" }],
          limit: 200,
          params: { dateField: "dueDate", askRange: true },
        },
      },
      {
        slotId: "bid-count",
        name: "Bid pipeline count",
        description:
          "Private bid count created from the Estimating / Bids dashboard.",
        asKpi: true,
        config: {
          source: "bids",
          columns: ["title"],
          filters: [{ field: "stateCategory", op: "ne", value: "end" }],
          output: "kpi",
          metric: { agg: "count" },
          params: { dateField: "dueDate", askRange: true },
        },
      },
    ],
  },
];
export function dashboardTemplateByKey(key: string) {
  return DASHBOARD_TEMPLATES.find(t => t.key === key);
}
/** Version is recorded so future library changes never rewrite a user's copy. */
export function dashboardTemplateKey(
  t: Pick<DashboardTemplate, "key" | "version">
): string {
  return `${t.key}@${t.version}`;
}
export function copyTemplateWidgets(
  t: Pick<DashboardTemplate, "widgets">
): WidgetInput[] {
  return structuredClone(t.widgets);
}

export type CompanyTemplateReport = {
  sourceId: number;
  name: string;
  description: string | null;
  config: ReportConfig;
};
/** Versioned envelope stored in the existing dashboard_templates.widgets JSON.
 * Old rows are plain widget arrays and remain readable without migration. */
export type CompanyTemplatePayload = {
  version: 1;
  widgets: WidgetInput[];
  reports: CompanyTemplateReport[];
};
const companyTemplatePayloadSchema = z.object({
  version: z.literal(1),
  widgets: dashboardWidgetsSchema,
  reports: z
    .array(
      z.object({
        sourceId: z.number().int().positive(),
        name: z.string().min(1).max(200),
        description: z.string().nullable(),
        // Full saved-report config validation is performed by the server's existing
        // report config schema before capture and before inserting private copies.
        config: z.custom<ReportConfig>(
          v => !!v && typeof v === "object" && !Array.isArray(v)
        ),
      })
    )
    .max(DASHBOARD_WIDGET_CAP),
});
export function readCompanyTemplate(payload: unknown): CompanyTemplatePayload {
  const parsed = Array.isArray(payload)
    ? {
        version: 1 as const,
        widgets: dashboardWidgetsSchema.parse(payload),
        reports: [],
      }
    : companyTemplatePayloadSchema.parse(payload);
  return structuredClone(parsed);
}
export function widgetReportId(w: WidgetInput): number | undefined {
  return w.type === "kpi"
    ? w.config.reportId
    : w.type === "report" || w.type === undefined
      ? w.reportId
      : undefined;
}
export function templateReportIds(widgets: readonly WidgetInput[]): number[] {
  return [
    ...new Set(
      widgets.flatMap(w => {
        const id = widgetReportId(w);
        return id === undefined ? [] : [id];
      })
    ),
  ];
}
/** Capture definitions, not result data. Ignore unrelated / unreadable reports. */
export function captureCompanyTemplate(
  rawWidgets: unknown,
  reports: readonly (Omit<CompanyTemplateReport, "sourceId"> & {
    id: number;
    ownerId: number;
    isShared: boolean;
  })[],
  viewer: { userId: number; isAdmin: boolean }
): CompanyTemplatePayload {
  const widgets = dashboardWidgetsSchema.parse(rawWidgets);
  const needed = new Set(templateReportIds(widgets));
  const captured = new Map<number, CompanyTemplateReport>();
  for (const r of reports) {
    if (
      !needed.has(r.id) ||
      !(viewer.isAdmin || r.ownerId === viewer.userId || r.isShared)
    )
      continue;
    captured.set(r.id, {
      sourceId: r.id,
      name: r.name,
      description: r.description,
      config: r.config,
    });
  }
  return structuredClone({
    version: 1,
    widgets,
    reports: [...captured.values()],
  });
}
function reportPlaceholder(w: WidgetInput, text: string): WidgetInput {
  // Do not retain source IDs, report configs or metadata in fallback tiles.
  return {
    id: w.id,
    size: w.size,
    type: "note",
    title: "Saved report not copied",
    config: { text },
  };
}
/** Copies to create once per source report. Never resolve legacy IDs against the
 * original admin's reports when the template did not capture their definitions. */
export function companyTemplateCopyPlan(
  payload: unknown,
  canCreateReports: boolean
) {
  const template = readCompanyTemplate(payload);
  const referenced = new Set(templateReportIds(template.widgets));
  const reports = [
    ...new Map(
      template.reports
        .filter(r => canCreateReports && referenced.has(r.sourceId))
        .map(r => [r.sourceId, r])
    ).values(),
  ];
  const available = new Set(reports.map(r => r.sourceId));
  let unavailableWidgetCount = 0;
  let restrictedWidgetCount = 0;
  const widgets = template.widgets.map(w => {
    const id = widgetReportId(w);
    if (id === undefined || available.has(id)) return w;
    if (!canCreateReports) {
      restrictedWidgetCount++;
      return reportPlaceholder(
        w,
        "Report creation access is required to copy this saved-report widget. Built-in widgets and notes remain available."
      );
    }
    unavailableWidgetCount++;
    return reportPlaceholder(
      w,
      "This template has no saved definition for this report. Ask an administrator to save the dashboard as a new company template."
    );
  });
  return { widgets, reports, unavailableWidgetCount, restrictedWidgetCount };
}
/** Both regular report widgets (including legacy widgets) and report-backed KPI
 * widgets must point only at the new owner's report IDs. Missing mappings close
 * safely as notes; original source report IDs must never survive a copy. */
export function remapTemplateReports(
  rawWidgets: unknown,
  reportIds: ReadonlyMap<number, number>
): WidgetInput[] {
  const widgets = dashboardWidgetsSchema.parse(rawWidgets).map(w => {
    const sourceId = widgetReportId(w);
    if (sourceId === undefined) return w;
    const reportId = reportIds.get(sourceId);
    if (!reportId)
      return reportPlaceholder(
        w,
        "A private report copy was not created for this widget."
      );
    return w.type === "kpi"
      ? { ...w, config: { ...w.config, reportId } }
      : { ...w, reportId };
  });
  return dashboardWidgetsSchema.parse(widgets);
}
/** Gallery responses contain layout / counts, never captured report definitions
 * or live source report IDs. Definitions are used only for authorized copies. */
export function companyTemplateSummary(payload: unknown) {
  const plan = companyTemplateCopyPlan(payload, true);
  return {
    widgets: plan.widgets.map(w =>
      widgetReportId(w) === undefined
        ? w
        : {
            ...reportPlaceholder(
              w,
              "A private saved report will be created with this widget."
            ),
            title: w.type === "kpi" ? "Report-backed KPI" : "Saved report",
          }
    ),
    reportCount: plan.reports.length,
    reportWidgetCount: readCompanyTemplate(payload).widgets.filter(
      w => widgetReportId(w) !== undefined
    ).length,
    unavailableWidgetCount: plan.unavailableWidgetCount,
  };
}
