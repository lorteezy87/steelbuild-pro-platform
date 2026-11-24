import { describe, expect, it } from "vitest";
import type { ReportConfig } from "../../../drizzle/schema";
import { REPORT_ROW_CAP, REPORT_SOURCES } from "../../../shared/reports";
import { REPORT_TEMPLATES } from "../../../shared/reportTemplates";
import {
  aggregate,
  aggregateReport,
  applyRunParams,
  bucketOf,
  kpiStatus,
} from "./aggregation";

const today = "2026-11-07";
const cols = REPORT_SOURCES.crew.columns;
const cfg = (extra: Partial<ReportConfig> = {}): ReportConfig => ({
  source: "crew",
  output: "table",
  columns: ["hours", "projectCode", "reportDate", "costAmount"],
  filters: [],
  ...extra,
});
const rows = [
  {
    id: 1,
    _projectId: 1,
    projectCode: "A",
    reportDate: "2026-11-02",
    hours: 2,
    costAmount: 20,
  },
  {
    id: 2,
    _projectId: 1,
    projectCode: "A",
    reportDate: "2026-11-04",
    hours: 3,
    costAmount: null,
  },
  {
    id: 3,
    _projectId: 1,
    projectCode: "A",
    reportDate: "2026-11-09",
    hours: 4,
    costAmount: 40,
  },
  {
    id: 4,
    _projectId: 2,
    projectCode: "B",
    reportDate: "2026-11-02",
    hours: 7,
    costAmount: null,
  },
];

describe("KPI thresholds", () => {
  it.each([
    [100, true, "green"],
    [110, true, "green"],
    [90, true, "amber"],
    [89.9, true, "red"],
    [100, false, "green"],
    [90, false, "green"],
    [110, false, "amber"],
    [110.1, false, "red"],
  ] as const)(
    "value %s higherIsBetter=%s gives %s",
    (value, higherIsBetter, status) => {
      expect(
        kpiStatus(value, { target: 100, higherIsBetter, amberPct: 10 }).status
      ).toBe(status);
    }
  );
  it("handles missing value, no target, zero and negative targets", () => {
    expect(kpiStatus(null, { target: 1 }).label).toBe("Not available");
    expect(kpiStatus(1).label).toBe("No target");
    expect(kpiStatus(-0.1, { target: 0 }).status).toBe("red");
    expect(kpiStatus(-105, { target: -100 }).status).toBe("amber");
  });
});
describe("pure report aggregation", () => {
  it("date buckets keep wall dates intact and weeks start Monday", () => {
    expect(bucketOf("2026-11-08", "week")).toBe("2026-11-02");
    expect(bucketOf("2026-11-01", "month")).toBe("2026-11");
    expect(bucketOf("2026-11-02", "day")).toBe("2026-11-02");
    expect(bucketOf(null, "week")).toBeNull();
  });
  it("table subtotals and grand total retain a numeric first column", () => {
    const result = aggregateReport(
      rows,
      cfg({ groupBy: "projectCode", subtotals: true }),
      cols,
      today
    );
    expect(
      result.rows.filter(r => r._rowType === "subtotal").map(r => r.hours)
    ).toEqual([9, 7]);
    expect(result.rows.at(-1)).toMatchObject({
      _rowType: "total",
      _label: "Grand total",
      hours: 16,
      costAmount: 60,
    });
  });
  it("crew template makes independent job × week, job, and grand subtotals", () => {
    const config = REPORT_TEMPLATES.find(
      t => t.key === "crew-hours-cost"
    )!.config;
    const result = aggregateReport(
      rows.map(r => ({ ...r, status: "approved" })),
      config,
      cols,
      today
    );
    expect(
      result.rows.filter(r => r._rowType).map(r => [r._label, r.hours])
    ).toEqual([
      ["A / 2026-11-02 subtotal", 5],
      ["A / 2026-11-09 subtotal", 4],
      ["A subtotal", 9],
      ["B / 2026-11-02 subtotal", 7],
      ["B subtotal", 7],
      ["Grand total", 16],
    ]);
  });
  it("bid pipeline summary is won divided by decided, excluding undecided", () => {
    const config = REPORT_TEMPLATES.find(t => t.key === "bid-pipeline")!.config;
    const result = aggregateReport(
      [
        { state: "Awarded", winRate: 100 },
        { state: "Converted", winRate: 100 },
        { state: "Lost", winRate: 0 },
        { state: "Lost", winRate: 0 },
        { state: "Draft", winRate: null },
        { state: "No Bid", winRate: null },
      ],
      config,
      REPORT_SOURCES.bids.columns,
      today
    );
    expect(result.summary).toMatchObject({
      value: 50,
      agg: "avg",
      column: { key: "winRate", type: "percent" },
    });
    const empty = aggregateReport(
      [{ state: "Draft", winRate: null }],
      config,
      REPORT_SOURCES.bids.columns,
      today
    );
    expect(empty.summary?.value).toBeNull();
  });
  it("stacked series use distinct dimensions and weekly totals", () => {
    const result = aggregateReport(
      rows,
      cfg({
        output: "stacked",
        groupBy: "projectCode",
        seriesBy: "reportDate",
        metric: { field: "hours", agg: "sum" },
      }),
      cols,
      today
    );
    expect(result.stacked?.keys).toEqual([
      { key: "s0", label: "2026-11-02" },
      { key: "s1", label: "2026-11-09" },
    ]);
    expect(result.stacked?.rows).toEqual([
      { label: "A", s0: 5, s1: 4, total: 9 },
      { label: "B", s0: 7, s1: 0, total: 7 },
    ]);
  });
  it("pivot contains row, column and grand totals, including weighted average totals", () => {
    const result = aggregateReport(
      rows,
      cfg({
        output: "pivot",
        groupBy: "projectCode",
        seriesBy: "reportDate",
        metric: { field: "hours", agg: "sum" },
      }),
      cols,
      today
    );
    expect(result.rows).toEqual([
      { label: "A", s0: 5, s1: 4, total: 9 },
      { label: "B", s0: 7, s1: 0, total: 7 },
      { label: "Grand total", _rowType: "total", total: 16, s0: 12, s1: 4 },
    ]);
    const avg = aggregateReport(
      rows,
      cfg({
        output: "pivot",
        groupBy: "projectCode",
        seriesBy: "reportDate",
        metric: { field: "hours", agg: "avg" },
      }),
      cols,
      today
    );
    expect(avg.rows.at(-1)?.total).toBe(4);
    expect(avg.rows.at(-1)?.s0).toBe(4);
  });
  it.each(["sum", "avg", "min", "max"])(
    "masked values never become numeric zero for %s",
    agg => {
      expect(aggregate([null, undefined, ""], agg)).toBeNull();
      expect(aggregate([10, null, 20], agg)).toBe(
        agg === "sum" ? 30 : agg === "avg" ? 15 : agg === "min" ? 10 : 20
      );
    }
  );
  it.each(["table", "bar", "line", "pie", "kpi", "stacked", "pivot"] as const)(
    "masked money stays masked for %s output",
    output => {
      const result = aggregateReport(
        rows.map(r => ({ ...r, costAmount: null })),
        cfg({
          output,
          groupBy: "projectCode",
          seriesBy: "reportDate",
          subtotals: true,
          metric: { field: "costAmount", agg: "sum" },
          cumulative: true,
        }),
        cols,
        today
      );
      if (output === "table") {
        expect(result.rows.every(r => r.costAmount == null)).toBe(true);
        expect(result.summary?.value).toBeNull();
        expect(result.groups?.every(g => !("costAmount" in g.totals))).toBe(
          true
        );
      } else if (output === "kpi") expect(result.kpi?.value).toBeNull();
      else if (output === "pivot")
        expect(
          result.rows.every(
            r => r.total == null && r.s0 == null && r.s1 == null
          )
        ).toBe(true);
      else if (output === "stacked")
        expect(
          result.stacked?.rows.every(
            r => r.total == null && r.s0 == null && r.s1 == null
          )
        ).toBe(true);
      else expect(result.series?.every(s => s.value == null)).toBe(true);
    }
  );
  it("counts records separately from non-null metric field values", () => {
    expect(
      aggregateReport(rows, cfg({ output: "kpi" }), cols, today).kpi?.value
    ).toBe(4);
    expect(aggregate([null, 20, 30], "count")).toBe(2);
  });
  it("honors filters, sort and row limit, preserving matching count and truncation", () => {
    const result = aggregateReport(
      rows,
      cfg({
        filters: [{ field: "projectCode", op: "eq", value: "A" }],
        sort: [{ field: "hours", dir: "desc" }],
        limit: 2,
      }),
      cols,
      today
    );
    expect(result.rows.map(r => r.hours)).toEqual([4, 3]);
    expect(result.totalRows).toBe(3);
    expect(result.truncated).toBe(true);
  });
  it("bounds pivot width and data row count, declaring partial totals", () => {
    const wide = Array.from({ length: 105 }, (_, i) => ({
      projectCode: "A",
      workerName: `W${i}`,
      hours: 1,
    }));
    const result = aggregateReport(
      wide,
      cfg({
        output: "pivot",
        groupBy: "projectCode",
        seriesBy: "workerName",
        metric: { field: "hours", agg: "sum" },
      }),
      cols,
      today
    );
    expect(result.columns).toHaveLength(102);
    expect(result.truncated).toBe(true);
    expect(result.rows.at(-1)?.total).toBe(105);
    const huge = aggregateReport(
      Array.from({ length: REPORT_ROW_CAP + 1 }, () => rows[0]),
      cfg(),
      cols,
      today
    );
    expect(huge.totalRows).toBe(REPORT_ROW_CAP + 1);
    expect(huge.rows).toHaveLength(REPORT_ROW_CAP);
    expect(huge.truncated).toBe(true);
  });
});
describe("security and full-dataset regressions", () => {
  it("rejects unknown operational fields without reading even a getter", () => {
    const row = {
      ...rows[0],
      get secret() {
        throw new Error("read secret");
      },
    };
    for (const extra of [
      { metric: { field: "secret", agg: "sum" as const } },
      { groupBy: "secret" },
      { seriesBy: "secret" },
      { filters: [{ field: "secret", op: "gt", value: 0 }] },
      { sort: [{ field: "secret", dir: "asc" as const }] },
    ])
      expect(() => aggregateReport([row], cfg(extra), cols, today)).toThrow(
        "Unknown or unavailable report field: secret"
      );
  });
  it("small detail limits retain every group, job/week subtotal and full grand total", () => {
    const result = aggregateReport(
      rows,
      cfg({
        limit: 1,
        groupBy: "projectCode",
        seriesBy: "reportDate",
        subtotals: true,
        metric: { field: "hours", agg: "sum" },
      }),
      cols,
      today
    );
    expect(result.rows.filter(r => !r._rowType)).toHaveLength(1);
    expect(result.groups).toEqual([
      { key: "A", label: "A", count: 3, totals: { hours: 9, costAmount: 60 } },
      { key: "B", label: "B", count: 1, totals: { hours: 7 } },
    ]);
    expect(
      result.rows.filter(r => r._rowType).map(r => [r._label, r.hours])
    ).toEqual([
      ["A / 2026-11-02 subtotal", 5],
      ["A / 2026-11-09 subtotal", 4],
      ["A subtotal", 9],
      ["B / 2026-11-02 subtotal", 7],
      ["B subtotal", 7],
      ["Grand total", 16],
    ]);
    expect(result.summary?.value).toBe(16);
    expect(result.detailsTruncated).toBe(true);
    const filtered = aggregateReport(
      rows,
      cfg({
        limit: 1,
        groupBy: "projectCode",
        subtotals: true,
        filters: [{ field: "projectCode", op: "eq", value: "A" }],
      }),
      cols,
      today
    );
    expect(filtered.rows.at(-1)?.hours).toBe(9);
    expect(filtered.groups?.[0].count).toBe(3);
  });
  it("the global display cap does not discard data from summary and non-detail outputs", () => {
    const count = REPORT_ROW_CAP + 1;
    const input = Array.from({ length: count }, () => ({
      ...rows[0],
      hours: 1,
    }));
    const common = {
      limit: 1,
      groupBy: "projectCode",
      seriesBy: "reportDate",
      metric: { field: "hours", agg: "sum" as const },
    };
    const table = aggregateReport(
      input,
      cfg({ ...common, subtotals: true }),
      cols,
      today
    );
    expect(table.groups?.[0].count).toBe(count);
    expect(table.rows.at(-1)?.hours).toBe(count);
    expect(table.summary?.value).toBe(count);
    expect(
      aggregateReport(input, cfg({ ...common, output: "kpi" }), cols, today).kpi
        ?.value
    ).toBe(count);
    expect(
      aggregateReport(input, cfg({ ...common, output: "stacked" }), cols, today)
        .stacked?.rows[0].total
    ).toBe(count);
    expect(
      aggregateReport(
        input,
        cfg({ ...common, output: "pivot" }),
        cols,
        today
      ).rows.at(-1)?.total
    ).toBe(count);
  });
  it.each([false, true])(
    "line output skips missing, malformed and impossible dates (cumulative=%s)",
    cumulative => {
      const input = [
        { reportDate: "2026-11-02", hours: 2 },
        { reportDate: "2026-11-09", hours: 3 },
        ...[null, undefined, "", "invalid", "2026-02-30", "2026-13-01"].map(
          reportDate => ({ reportDate, hours: 999 })
        ),
      ];
      const result = aggregateReport(
        input,
        cfg({
          output: "line",
          groupBy: "reportDate",
          metric: { field: "hours", agg: "sum" },
          cumulative,
        }),
        cols,
        today
      );
      expect(result.series).toEqual([
        { label: "2026-11-02", value: 2 },
        { label: "2026-11-09", value: cumulative ? 5 : 3 },
      ]);
      const categorical = aggregateReport(
        input,
        cfg({
          output: "bar",
          groupBy: "reportDate",
          metric: { field: "hours", agg: "sum" },
        }),
        cols,
        today
      );
      expect(categorical.series?.some(s => s.label === "(blank)")).toBe(true);
    }
  );
  it("comparison lines skip undated rows and accumulate each series separately", () => {
    const input = [
      { projectCode: "A", reportDate: "2026-11-02", hours: 2 },
      { projectCode: "A", reportDate: "2026-11-09", hours: 3 },
      { projectCode: "B", reportDate: "2026-11-09", hours: 7 },
      { projectCode: "A", reportDate: null, hours: 999 },
    ];
    const result = aggregateReport(
      input,
      cfg({
        output: "line",
        groupBy: "reportDate",
        seriesBy: "projectCode",
        metric: { field: "hours", agg: "sum" },
        cumulative: true,
      }),
      cols,
      today
    );
    expect(result.stacked?.rows.map(r => [r.label, r.s0, r.s1])).toEqual([
      ["2026-11-02", 2, null],
      ["2026-11-09", 5, 7],
    ]);
  });
});
describe("runtime report parameters", () => {
  it("uses the source date default with inclusive bounds and visible project intersection", () => {
    expect(
      applyRunParams(
        rows,
        cfg(),
        cols,
        { projectIds: [1, 2, 999], from: "2026-11-02", to: "2026-11-04" },
        [1]
      ).map(r => r.id)
    ).toEqual([1, 2]);
    expect(
      applyRunParams(rows, cfg(), cols, { projectIds: [999] }, [1, 2])
    ).toEqual([]);
    expect(
      applyRunParams(rows, cfg(), cols, { projectIds: [] }, [1, 2])
    ).toEqual([]);
  });
  it("uses an explicit date field instead of the source default", () => {
    const config = {
      source: "tasks",
      output: "table",
      columns: [],
      filters: [],
      params: { dateField: "finishDate" },
    } as ReportConfig;
    expect(
      applyRunParams(
        [{ _projectId: 1, startDate: "2020-01-01", finishDate: "2026-11-07" }],
        config,
        REPORT_SOURCES.tasks.columns,
        { from: "2026-11-07", to: "2026-11-07" }
      )
    ).toHaveLength(1);
  });
  it("invalid explicit fields, malformed/missing dates and reversed bounds fail closed", () => {
    expect(
      applyRunParams(rows, cfg({ params: { dateField: "hours" } }), cols, {
        from: today,
      })
    ).toEqual([]);
    expect(
      applyRunParams(
        [
          { _projectId: 1, reportDate: "nonsense" },
          { _projectId: 1, reportDate: null },
        ],
        cfg(),
        cols,
        { to: today }
      )
    ).toEqual([]);
    expect(
      applyRunParams(rows, cfg(), cols, {
        from: "2026-11-08",
        to: "2026-11-02",
      })
    ).toEqual([]);
  });
  it("keeps no-param legacy runs and unrestricted run params backward compatible", () => {
    expect(applyRunParams(rows, cfg(), cols)).toBe(rows);
    expect(applyRunParams(rows, cfg(), cols, {})).toEqual(rows);
  });
});
