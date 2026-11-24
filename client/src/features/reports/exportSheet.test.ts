import { describe, expect, it } from "vitest";
import {
  buildExportCsv,
  buildExportSheet,
  csvCell,
  exportTable,
  spreadsheetText,
} from "./exportSheet";
import {
  aggregateReport,
  type ReportResult,
} from "../../../../server/services/reports/aggregation";
import { REPORT_SOURCES } from "../../../../shared/reports";

const table = (extra: Partial<ReportResult> = {}): ReportResult => ({
  output: "table",
  columns: [],
  rows: [],
  totalRows: 1,
  truncated: false,
  ...extra,
});
describe("report export sheet builder", () => {
  it("emits numbers, dates, money, percentage and booleans as typed cells", () => {
    const result = table({
      columns: [
        { key: "n", label: "Number", type: "number" },
        { key: "d", label: "Date", type: "date" },
        { key: "money", label: "Money", type: "currency" },
        { key: "pct", label: "Percentage", type: "percent" },
        { key: "b", label: "Checked", type: "boolean" },
        { key: "stage", label: "Stage", type: "enum", options: { won: "Won" } },
      ],
      rows: [
        {
          n: "12.5",
          d: "2026-11-07",
          money: 15.25,
          pct: 50,
          b: false,
          stage: "won",
        },
      ],
    });
    const sheet = buildExportSheet(result, "Typed report", "2026-11-07");
    expect(sheet.rows[0].cells).toEqual([
      12.5,
      new Date("2026-11-07T00:00:00Z"),
      15.25,
      50,
      false,
      "Won",
    ]);
    expect(sheet.columns.map(c => c.format)).toEqual([
      "#,##0.##",
      "yyyy-mm-dd",
      '"$"#,##0.00;[Red]("$"#,##0.00)',
      '0.0"%"',
      undefined,
      undefined,
    ]);
  });
  it("preserves timestamp date objects, invalid numeric/date blanks and masked values", () => {
    const sheet = buildExportSheet(
      table({
        columns: [
          { key: "d", label: "Date", type: "date" },
          { key: "m", label: "Money", type: "currency" },
        ],
        rows: [
          { d: new Date("2026-11-07T08:00:00Z"), m: null },
          { d: "2026-02-30", m: "invalid" },
        ],
      }),
      "Report"
    );
    expect(sheet.rows[0].cells).toEqual([
      new Date("2026-11-07T08:00:00Z"),
      null,
    ]);
    expect(sheet.rows[1].cells).toEqual([null, null]);
  });
  it("sanitizes worksheet/file names, limits worksheet names to 31 and supplies fallbacks", () => {
    const sheet = buildExportSheet(
      table(),
      "'Danger:[/\\?*] Report Very Long Name'",
      "2026-11-07"
    );
    expect(sheet.name.length).toBeLessThanOrEqual(31);
    expect(sheet.name).not.toMatch(/[\\/?*\[\]:]/);
    expect(sheet.name).not.toMatch(/^'|'$/);
    expect(sheet.fileBase).not.toMatch(/[\\/?*\[\]:]/);
    expect(sheet.fileBase).toContain("2026-11-07");
    expect(buildExportSheet(table(), "", "").name).toBe("Report");
    expect(buildExportSheet(table(), "", "2026-11-07").fileBase).toBe(
      "report 2026-11-07"
    );
  });
  it("subtotal labels never overwrite a numeric first cell in CSV/Excel/print table layout", () => {
    const result = aggregateReport(
      [
        { projectCode: "A", hours: 2 },
        { projectCode: "A", hours: 3 },
      ],
      {
        source: "crew",
        columns: ["hours", "projectCode"],
        filters: [],
        groupBy: "projectCode",
        output: "table",
        subtotals: true,
      },
      REPORT_SOURCES.crew.columns,
      "2026-11-07"
    );
    const raw = exportTable(result);
    expect(raw.columns.map(c => c.key)).toEqual([
      "_totalLabel",
      "hours",
      "projectCode",
    ]);
    expect(raw.rows.at(-1)).toMatchObject({
      _totalLabel: "Grand total",
      hours: 5,
    });
    const sheet = buildExportSheet(result, "Hours", "2026-11-07");
    expect(sheet.rows.map(r => r.cells)).toEqual([
      [null, 2, "A"],
      [null, 3, "A"],
      ["A subtotal", 5, null],
      ["Grand total", 5, null],
    ]);
    expect(sheet.rows.map(r => r.bold)).toEqual([false, false, true, true]);
  });
  it("keeps date/boolean first columns typed when adding subtotal label column", () => {
    const result = table({
      columns: [
        { key: "d", label: "Date", type: "date" },
        { key: "n", label: "Count", type: "number" },
      ],
      rows: [
        { d: "2026-11-07", n: 2 },
        { _label: "Grand total", _rowType: "total", n: 2 },
      ],
    });
    expect(buildExportSheet(result, "Report").rows[0].cells).toEqual([
      null,
      new Date("2026-11-07T00:00:00Z"),
      2,
    ]);
  });
  it("exports pivot column order, row totals and grand total without extra label duplication", () => {
    const result = aggregateReport(
      [
        { projectCode: "A", reportDate: "2026-11-02", hours: 2 },
        { projectCode: "B", reportDate: "2026-11-09", hours: 3 },
      ],
      {
        source: "crew",
        columns: [],
        filters: [],
        output: "pivot",
        groupBy: "projectCode",
        seriesBy: "reportDate",
        metric: { field: "hours", agg: "sum" },
      },
      REPORT_SOURCES.crew.columns,
      "2026-11-07"
    );
    const sheet = buildExportSheet(result, "Pivot");
    expect(sheet.columns.map(c => c.label)).toEqual([
      "Job #",
      "2026-11-02",
      "2026-11-09",
      "Total",
    ]);
    expect(sheet.rows.map(r => r.cells)).toEqual([
      ["A", 2, 0, 2],
      ["B", 0, 3, 3],
      ["Grand total", 2, 3, 5],
    ]);
    expect(sheet.rows.at(-1)?.bold).toBe(true);
  });
  it("exports KPI, stacked and basic charts including masked null metrics", () => {
    expect(
      buildExportSheet(
        table({
          output: "kpi",
          kpi: { value: 5, target: 4, status: "green", label: "Target met" },
        }),
        "KPI"
      ).rows[0].cells
    ).toEqual([5, 4, "Target met"]);
    expect(
      buildExportSheet(
        table({
          output: "stacked",
          stacked: {
            keys: [{ key: "s0", label: "Week 1" }],
            rows: [{ label: "A", s0: 5, total: 5 }],
          },
        }),
        "Stack"
      ).rows[0].cells
    ).toEqual(["A", 5, 5]);
    expect(
      buildExportSheet(
        table({ output: "bar", series: [{ label: "A", value: null }] }),
        "Bar"
      ).rows[0].cells
    ).toEqual(["A", null]);
  });
  it("exports configured table summaries without summing percentages", () => {
    const result = table({
      columns: [{ key: "winRate", label: "Win rate", type: "percent" }],
      rows: [{ winRate: 100 }, { winRate: 0 }],
      summary: {
        column: { key: "winRate", label: "Win rate", type: "percent" },
        agg: "avg",
        value: 50,
      },
    });
    expect(buildExportSheet(result, "Bids").rows.at(-1)).toEqual({
      cells: ["Win rate (avg)", 50],
      bold: true,
    });
  });
  it("user strings remain strings, never Excel formula objects", () => {
    const result = table({
      columns: [{ key: "text", label: "Text", type: "text" }],
      rows: [{ text: '=HYPERLINK("https://example.com")' }],
    });
    expect(typeof buildExportSheet(result, "Text").rows[0].cells[0]).toBe(
      "string"
    );
  });
});

describe("spreadsheet formula neutralization", () => {
  it.each([
    "=1+1",
    "+SUM(1,2)",
    "-2",
    "@SUM(A1)",
    " =1",
    "  +1",
    "\t=1",
    "\r=1",
    "\n=1",
    "\tordinary",
    "\rordinary",
    "\nordinary",
    "\u0000\u0001 =1",
    " \t\r\n-2",
    "\u0085@SUM(A1)",
    "\u200b=1",
    "\u00a0+1",
  ])("neutralizes data AND header string %j in CSV and xlsx", text => {
    const result = table({
      columns: [{ key: "text", label: text, type: "text" }],
      rows: [{ text }],
    });
    expect(spreadsheetText(text)).toBe(`'${text}`);
    const escaped = `"'${text.replaceAll('"', '""')}"`;
    expect(buildExportCsv(result)).toBe(`${escaped}\r\n${escaped}`);
    const sheet = buildExportSheet(result, "Text");
    expect(sheet.columns[0].label).toBe(`'${text}`);
    expect(sheet.rows[0].cells[0]).toBe(`'${text}`);
  });
  it("keeps actual negative numbers numeric, but protects negative strings", () => {
    expect(csvCell(-12.5)).toBe('"-12.5"');
    expect(csvCell("-12.5")).toBe('"\'-12.5"');
    const sheet = buildExportSheet(
      table({
        columns: [
          { key: "n", label: "Number", type: "number" },
          { key: "t", label: "Text", type: "text" },
        ],
        rows: [{ n: -12.5, t: "-12.5" }],
      }),
      "Numbers"
    );
    expect(sheet.rows[0].cells).toEqual([-12.5, "'-12.5"]);
  });
  it("protects enum display labels, arrays and synthesized chart headers", () => {
    const result = table({
      columns: [
        { key: "stage", label: "Stage", type: "enum", options: { x: "\t=1" } },
        { key: "list", label: "List", type: "text" },
      ],
      rows: [{ stage: "x", list: [" =1", "ordinary"] }],
    });
    expect(buildExportSheet(result, "Labels").rows[0].cells).toEqual([
      "'\t=1",
      "' =1, ordinary",
    ]);
    expect(csvCell([" =1", "ordinary"])).toBe('"\' =1, ordinary"');
    const chart = table({
      output: "stacked",
      stacked: {
        keys: [{ key: "s0", label: "\t=1" }],
        rows: [{ label: " \n@1", s0: -3, total: -3 }],
      },
    });
    expect(buildExportCsv(chart)).toContain('"\'\t=1"');
    expect(buildExportSheet(chart, "Chart").rows[0].cells).toEqual([
      "' \n@1",
      -3,
      -3,
    ]);
  });
  it.each([
    "ordinary",
    " value",
    "  ",
    "A=1",
    "'already protected",
    "2026-11-07",
  ])("preserves harmless string %j", text => {
    expect(spreadsheetText(text)).toBe(text);
  });
});
