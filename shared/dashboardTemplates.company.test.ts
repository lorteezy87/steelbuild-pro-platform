import { describe, expect, it } from "vitest";
import type { ReportConfig } from "../drizzle/schema";
import {
  captureCompanyTemplate,
  companyTemplateCopyPlan,
  companyTemplateSummary,
  readCompanyTemplate,
  remapTemplateReports,
  templateReportIds,
  type CompanyTemplatePayload,
} from "./dashboardTemplates";
import { dashboardWidgetsSchema, type WidgetInput } from "./dashboardWidgets";

const config: ReportConfig = {
  source: "tasks",
  columns: ["name"],
  filters: [{ field: "status", op: "eq", value: "active" }],
  output: "table",
  params: { askJob: true, askRange: true },
};
const widgets: WidgetInput[] = dashboardWidgetsSchema.parse([
  { id: "legacy", reportId: 11, size: "md", title: "Legacy report" },
  { id: "report", type: "report", reportId: 12, size: "full" },
  {
    id: "report-kpi",
    type: "kpi",
    size: "sm",
    title: "Report KPI",
    config: { reportId: 11, target: 75, higherIsBetter: false, amberPct: 5 },
  },
  { id: "builtin", type: "builtin", size: "lg", config: { key: "tons" } },
  {
    id: "builtin-kpi",
    type: "kpi",
    size: "sm",
    config: { measure: "openRfis", target: 0 },
  },
  { id: "note", type: "note", size: "full", config: { text: "Team notes" } },
]);
const reports = [
  {
    id: 11,
    ownerId: 1,
    isShared: false,
    name: "Owned report",
    description: "A report definition, not its data",
    config,
  },
  {
    id: 12,
    ownerId: 9,
    isShared: false,
    name: "Other private report",
    description: null,
    config: { ...config, output: "bar" as const },
  },
  {
    id: 99,
    ownerId: 1,
    isShared: true,
    name: "Unreferenced",
    description: null,
    config,
  },
];
const capture = () =>
  captureCompanyTemplate(widgets, reports, { userId: 1, isAdmin: true });

describe("company dashboard template report definitions (DB-free)", () => {
  it("finds report IDs from legacy, report and report-KPI widgets exactly once", () => {
    expect(templateReportIds(widgets)).toEqual([11, 12]);
  });
  it("captures only referenced reports an admin can open, including private reports", () => {
    const payload = capture();
    expect(payload.version).toBe(1);
    expect(payload.reports).toEqual(
      reports.slice(0, 2).map(r => ({
        sourceId: r.id,
        name: r.name,
        description: r.description,
        config: r.config,
      }))
    );
    expect(payload.reports[0]).not.toHaveProperty("ownerId");
    expect(payload.reports[0]).not.toHaveProperty("isShared");
  });
  it("does not capture unreadable or unrelated report definitions", () => {
    const payload = captureCompanyTemplate(widgets, reports, {
      userId: 1,
      isAdmin: false,
    });
    expect(payload.reports.map(r => r.sourceId)).toEqual([11]);
    const shared = reports.map(r => ({ ...r, isShared: true }));
    expect(
      captureCompanyTemplate(widgets, shared, {
        userId: 7,
        isAdmin: false,
      }).reports.map(r => r.sourceId)
    ).toEqual([11, 12]);
  });
  it("captures an independent snapshot unaffected by later source changes", () => {
    const source = structuredClone(reports);
    const payload = captureCompanyTemplate(widgets, source, {
      userId: 1,
      isAdmin: true,
    });
    source[0].config.columns.push("budget");
    source[0].name = "Changed later";
    expect(payload.reports[0].name).toBe("Owned report");
    expect(payload.reports[0].config.columns).toEqual(["name"]);
  });
  it("round-trips the stored JSON payload without a schema migration", () => {
    const payload = capture();
    expect(readCompanyTemplate(JSON.parse(JSON.stringify(payload)))).toEqual(
      payload
    );
  });
  it("plans one private copy per referenced source, not one per widget", () => {
    const plan = companyTemplateCopyPlan(capture(), true);
    expect(plan.reports.map(r => r.sourceId)).toEqual([11, 12]);
    expect(plan.widgets).toEqual(widgets);
    expect(plan.unavailableWidgetCount).toBe(0);
    expect(plan.restrictedWidgetCount).toBe(0);
  });
  it("remaps legacy reports, explicit report widgets and nested KPI report IDs", () => {
    const payload = capture();
    const copy = remapTemplateReports(
      companyTemplateCopyPlan(payload, true).widgets,
      new Map([
        [11, 101],
        [12, 102],
      ])
    );
    expect(copy[0]).toMatchObject({
      reportId: 101,
      size: "md",
      title: "Legacy report",
    });
    expect(copy[1]).toMatchObject({ reportId: 102, type: "report" });
    expect(copy[2]).toMatchObject({
      type: "kpi",
      config: { reportId: 101, target: 75, higherIsBetter: false, amberPct: 5 },
    });
    expect(copy.slice(3)).toEqual(widgets.slice(3));
    expect(templateReportIds(copy)).toEqual([101, 102]);
    expect(payload).toEqual(capture());
    expect(dashboardWidgetsSchema.safeParse(copy).success).toBe(true);
  });
  it("creates no report plan without report.create and replaces dependencies with safe notes", () => {
    const plan = companyTemplateCopyPlan(capture(), false);
    expect(plan.reports).toEqual([]);
    expect(plan.restrictedWidgetCount).toBe(3);
    expect(templateReportIds(plan.widgets)).toEqual([]);
    for (const w of plan.widgets.slice(0, 3)) {
      expect(w.type).toBe("note");
      expect(JSON.stringify(w)).toContain("Report creation access is required");
      expect(w).not.toHaveProperty("reportId");
      expect(w.title).toBe("Saved report not copied");
    }
    expect(plan.widgets.slice(3)).toEqual(widgets.slice(3));
    expect(dashboardWidgetsSchema.safeParse(plan.widgets).success).toBe(true);
  });
  it("reads old company widget arrays and never follows their live source report IDs", () => {
    expect(readCompanyTemplate(widgets).reports).toEqual([]);
    const plan = companyTemplateCopyPlan(widgets, true);
    expect(plan.reports).toEqual([]);
    expect(plan.unavailableWidgetCount).toBe(3);
    expect(templateReportIds(plan.widgets)).toEqual([]);
    expect(JSON.stringify(plan.widgets[0])).toContain("Ask an administrator");
    expect(plan.widgets.slice(3)).toEqual(widgets.slice(3));
  });
  it("marks deleted / uncaptured definitions and missing remappings without original IDs", () => {
    const payload = capture();
    payload.reports = payload.reports.filter(r => r.sourceId !== 12);
    const plan = companyTemplateCopyPlan(payload, true);
    expect(plan.unavailableWidgetCount).toBe(1);
    expect(plan.widgets[1].type).toBe("note");
    const copy = remapTemplateReports(plan.widgets, new Map([[11, 101]]));
    expect(templateReportIds(copy)).toEqual([101]);
    expect(
      remapTemplateReports(widgets, new Map()).every(
        w =>
          w.type === "note" ||
          w.type === "builtin" ||
          (w.type === "kpi" && !!w.config.measure)
      )
    ).toBe(true);
  });
  it("does not expose captured configs, report names/descriptions or source IDs in the gallery", () => {
    const summary = companyTemplateSummary(capture());
    expect(summary.reportCount).toBe(2);
    expect(summary.reportWidgetCount).toBe(3);
    expect(summary.unavailableWidgetCount).toBe(0);
    expect(templateReportIds(summary.widgets)).toEqual([]);
    expect(summary).not.toHaveProperty("reports");
    expect(JSON.stringify(summary)).not.toContain("Owned report");
    expect(JSON.stringify(summary)).not.toContain("Other private report");
    expect(JSON.stringify(summary)).not.toContain("A report definition");
    expect(JSON.stringify(summary)).not.toContain('"source":"tasks"');
  });
  it("reports missing-definition counts for older gallery templates", () => {
    const summary = companyTemplateSummary(widgets);
    expect(summary.reportCount).toBe(0);
    expect(summary.reportWidgetCount).toBe(3);
    expect(summary.unavailableWidgetCount).toBe(3);
    expect(templateReportIds(summary.widgets)).toEqual([]);
  });
  it("ignores orphan and duplicate captured definitions when planning copies", () => {
    const payload = capture();
    payload.reports.push(payload.reports[0], {
      ...payload.reports[0],
      sourceId: 999,
    });
    expect(
      companyTemplateCopyPlan(payload, true).reports.map(r => r.sourceId)
    ).toEqual([11, 12]);
  });
  it("keeps exactly sixteen widgets and rejects seventeen, including in new payloads", () => {
    const sixteen = Array.from({ length: 16 }, (_, i) => ({
      ...widgets[0],
      id: `slot-${i}`,
    }));
    const payload = captureCompanyTemplate(sixteen, reports, {
      userId: 1,
      isAdmin: true,
    });
    expect(companyTemplateCopyPlan(payload, false).widgets).toHaveLength(16);
    expect(
      remapTemplateReports(payload.widgets, new Map([[11, 101]]))
    ).toHaveLength(16);
    expect(() =>
      captureCompanyTemplate(
        [...sixteen, { ...widgets[0], id: "extra" }],
        reports,
        { userId: 1, isAdmin: true }
      )
    ).toThrow();
    expect(() =>
      readCompanyTemplate({
        ...payload,
        widgets: [...sixteen, { ...widgets[0], id: "extra" }],
      })
    ).toThrow();
  });
  it("keeps existing widget validation and rejects malformed or future-version payloads", () => {
    expect(() => readCompanyTemplate({ ...capture(), version: 2 })).toThrow();
    expect(() =>
      readCompanyTemplate({
        ...capture(),
        widgets: [
          {
            type: "kpi",
            size: "sm",
            config: { measure: "openRfis", reportId: 11 },
          },
        ],
      })
    ).toThrow();
    expect(() =>
      readCompanyTemplate({
        ...capture(),
        reports: [{ ...capture().reports[0], config: null }],
      })
    ).toThrow();
  });
});
