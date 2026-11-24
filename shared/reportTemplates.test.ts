import { describe, expect, it } from "vitest";
import { REPORT_TEMPLATES } from "./reportTemplates";
import {
  DASHBOARD_WIDGET_CAP,
  REPORT_SOURCES,
  type SourceKey,
} from "./reports";
import { FILTER_OPS } from "./filters";

describe("O52 report template library", () => {
  it("contains every required template exactly once and preserves dashboard cap 16", () => {
    expect(REPORT_TEMPLATES.map(t => t.key).sort()).toEqual(
      [
        "weekly-job-status",
        "tons-by-week-plan",
        "delivery-on-time",
        "late-deliveries",
        "rfi-aging",
        "submittal-log",
        "change-order-log",
        "delay-compliance",
        "backcharge-recovery",
        "crew-hours-cost",
        "equipment-hours",
        "timesheet-person",
        "expenses-code",
        "job-cost-margin",
        "bid-pipeline",
        "drawing-register",
      ].sort()
    );
    expect(DASHBOARD_WIDGET_CAP).toBe(16);
  });
  it.each(REPORT_TEMPLATES)(
    "$key validates columns, filters, output, dimensions and metrics",
    t => {
      const cfg = t.config;
      const source = REPORT_SOURCES[cfg.source as SourceKey];
      expect(source).toBeDefined();
      const catalog = new Map(source.columns.map(c => [c.key, c]));
      expect(t.version).toBeGreaterThanOrEqual(1);
      expect(cfg.templateKey).toBe(t.key);
      expect(cfg.columns.length).toBeGreaterThan(0);
      expect(cfg.columns.length).toBeLessThanOrEqual(40);
      for (const key of cfg.columns) expect(catalog.has(key), key).toBe(true);
      for (const f of cfg.filters) {
        expect(catalog.has(f.field), f.field).toBe(true);
        expect(f.op in FILTER_OPS, f.op).toBe(true);
        const column = catalog.get(f.field)!;
        if (column.options && ["eq", "ne", "in", "nin"].includes(f.op)) {
          for (const v of Array.isArray(f.value) ? f.value : [f.value])
            expect(String(v) in column.options).toBe(true);
        }
      }
      expect([
        "table",
        "bar",
        "line",
        "pie",
        "kpi",
        "stacked",
        "pivot",
      ]).toContain(cfg.output);
      for (const key of [
        cfg.groupBy,
        cfg.seriesBy,
        ...(cfg.sort ?? []).map(s => s.field),
      ])
        if (key) expect(catalog.has(key), key).toBe(true);
      if (cfg.metric?.field)
        expect(["number", "currency", "percent"]).toContain(
          catalog.get(cfg.metric.field)?.type
        );
      if (cfg.metric)
        expect(["count", "sum", "avg", "min", "max"]).toContain(cfg.metric.agg);
      if (cfg.metric && cfg.metric.agg !== "count")
        expect(cfg.metric.field).toBeTruthy();
      if (cfg.params?.dateField)
        expect(catalog.get(cfg.params.dateField)?.type).toBe("date");
      if (cfg.source === "logs")
        expect(["rfi", "submittal", "co", "delay", "backcharge"]).toContain(
          cfg.appKey
        );
    }
  );
  it.each(Object.values(REPORT_SOURCES))(
    "$key has valid default columns and date",
    source => {
      expect(new Set(source.columns.map(c => c.key)).size).toBe(
        source.columns.length
      );
      for (const key of source.defaultColumns)
        expect(source.columns.some(c => c.key === key)).toBe(true);
      expect(
        source.columns.find(c => c.key === source.defaultDateColumn)?.type
      ).toBe("date");
    }
  );
});
