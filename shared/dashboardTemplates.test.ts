import { describe, expect, it } from "vitest";
import {
  DASHBOARD_TEMPLATES,
  copyTemplateWidgets,
  dashboardTemplateByKey,
  dashboardTemplateKey,
} from "./dashboardTemplates";
import {
  BUILTIN_WIDGETS,
  KPI_MEASURES,
  WIDGET_SIZES,
  dashboardWidgetsSchema,
} from "./dashboardWidgets";
import { DASHBOARD_WIDGET_CAP } from "./reports";

describe("versioned dashboard templates", () => {
  it("defines the seven approved templates", () =>
    expect(DASHBOARD_TEMPLATES.map(t => t.name)).toEqual([
      "Executive Portfolio",
      "PM Weekly",
      "Superintendent / Field",
      "Fabrication & Deliveries",
      "Cost & Change Orders",
      "Safety & Delays",
      "Estimating / Bids",
    ]));
  it("has unique keys and records a version in each provenance key", () => {
    expect(new Set(DASHBOARD_TEMPLATES.map(t => t.key)).size).toBe(
      DASHBOARD_TEMPLATES.length
    );
    for (const t of DASHBOARD_TEMPLATES) {
      expect(t.version).toBeGreaterThan(0);
      expect(dashboardTemplateKey(t)).toBe(`${t.key}@${t.version}`);
      expect(dashboardTemplateKey(t).length).toBeLessThanOrEqual(64);
    }
  });
  it.each(DASHBOARD_TEMPLATES.map(t => [t.name, t] as const))(
    "%s validates and uses only catalog widgets with unique IDs",
    (_name, t) => {
      expect(dashboardWidgetsSchema.safeParse(t.widgets).success).toBe(true);
      expect(t.widgets.length).toBeLessThanOrEqual(DASHBOARD_WIDGET_CAP);
      expect(t.widgets.length).toBeGreaterThan(0);
      expect(new Set(t.widgets.map(w => w.id)).size).toBe(t.widgets.length);
      for (const w of t.widgets) {
        expect(w.id).toBeTruthy();
        expect(w.size in WIDGET_SIZES).toBe(true);
        expect(["report", "kpi", "builtin", "note"]).toContain(w.type);
        if (w.type === "builtin")
          expect(w.config.key in BUILTIN_WIDGETS).toBe(true);
        if (w.type === "kpi" && w.config.measure)
          expect(w.config.measure in KPI_MEASURES).toBe(true);
      }
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.category).toBeTruthy();
    }
  );
  it("prompts PM Weekly for one job", () =>
    expect(dashboardTemplateByKey("pm-weekly")?.requiresJob).toBe(true));
  it("has a built-in/KPI/note fallback at every optional saved-report slot", () => {
    for (const t of DASHBOARD_TEMPLATES)
      for (const r of t.reports ?? []) {
        const slot = t.widgets.find(w => w.id === r.slotId);
        expect(slot).toBeTruthy();
        expect(["builtin", "kpi", "note"]).toContain(slot?.type);
        expect(r.config.source).toBeTruthy();
        expect(r.config.output).toBe(r.asKpi ? "kpi" : "table");
      }
  });
  it("never contains a persisted report ID that could belong to another user", () => {
    for (const t of DASHBOARD_TEMPLATES)
      for (const w of t.widgets) {
        if (w.type === "report") expect(w.reportId).toBeUndefined();
        if (w.type === "kpi") expect(w.config.reportId).toBeUndefined();
      }
  });
  it("creates independently editable deep copies", () => {
    const template = DASHBOARD_TEMPLATES[0];
    const copy = copyTemplateWidgets(template);
    expect(copy).toEqual(template.widgets);
    copy[0].title = "Changed";
    if (copy[0].type === "kpi") copy[0].config.target = 999;
    expect(template.widgets[0].title).not.toBe("Changed");
    expect(copy).not.toEqual(template.widgets);
  });
  it("returns undefined for unknown template keys", () =>
    expect(dashboardTemplateByKey("unknown")).toBeUndefined());
});
