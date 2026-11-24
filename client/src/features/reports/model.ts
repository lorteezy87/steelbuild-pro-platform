import type { inferRouterInputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import type { RouterOutputs } from "@/lib/ref";
import {
  REPORT_SOURCES,
  type ColumnDef,
  type SourceKey,
} from "@shared/reports";
import { fmtDate, fmtMoney, fmtNum, fmtPct } from "@/lib/format";
import { buildExportCsv, buildExportSheet } from "./exportSheet";

export type ReportConfig =
  inferRouterInputs<AppRouter>["reports"]["run"]["config"];
export type ReportRunParams = NonNullable<
  inferRouterInputs<AppRouter>["reports"]["run"]["params"]
>;
export type ReportData = RouterOutputs["reports"]["run"];
export type Widget =
  inferRouterInputs<AppRouter>["boards"]["save"]["widgets"][number];
export const defaultConfig = (source: SourceKey = "jobs"): ReportConfig => ({
  source,
  columns: [...REPORT_SOURCES[source].defaultColumns],
  filters: [],
  output: "table",
  sort: [],
  metric: { agg: "count" },
  dateBucket: "week",
  limit: 15000,
});
export function normalizeConfig(
  config: RouterOutputs["reports"]["get"]["config"]
): ReportConfig {
  const outputs = [
    "table",
    "bar",
    "line",
    "pie",
    "kpi",
    "stacked",
    "pivot",
  ] as const;
  return {
    ...defaultConfig(
      config.source in REPORT_SOURCES ? (config.source as SourceKey) : "jobs"
    ),
    ...config,
    source:
      config.source in REPORT_SOURCES ? (config.source as SourceKey) : "jobs",
    output: (outputs as readonly string[]).includes(config.output)
      ? (config.output as ReportConfig["output"])
      : "table",
  } as ReportConfig;
}
export function formatCell(value: unknown, column: ColumnDef): string {
  if (value == null || value === "") return "—";
  if (Array.isArray(value))
    return value.map(v => formatCell(v, column)).join(", ");
  switch (column.type) {
    case "currency":
      return fmtMoney(Number(value), { cents: true });
    case "number":
      return fmtNum(Number(value), Number.isInteger(Number(value)) ? 0 : 2);
    case "percent":
      return fmtPct(Number(value), 1);
    case "date":
      return fmtDate(
        value instanceof Date ? value.toISOString().slice(0, 10) : String(value)
      );
    case "boolean":
      return value ? "Yes" : "No";
    default:
      return column.options?.[String(value)] ?? String(value);
  }
}
export function exportCsv(result: ReportData, name: string) {
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + buildExportCsv(result)], {
      type: "text/csv;charset=utf-8",
    })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^\w -]/g, "_") || "report"}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportXlsx(result: ReportData, name: string) {
  const { default: ExcelJS } = await import("exceljs");
  const sheetData = buildExportSheet(result, name);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SteelBuild Pro";
  const sheet = workbook.addWorksheet(sheetData.name, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = sheetData.columns.map(c => ({
    header: c.label,
    key: c.key,
    width: Math.min(40, Math.max(16, c.label.length + 2)),
    style: c.format ? { numFmt: c.format } : {},
  }));
  sheet.getRow(1).font = { bold: true };
  for (const row of sheetData.rows) {
    const added = sheet.addRow(row.cells);
    if (row.bold) added.font = { bold: true };
  }
  if (sheetData.columns.length)
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: {
        row: Math.max(1, sheet.rowCount),
        column: sheetData.columns.length,
      },
    };
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(buffer)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sheetData.fileBase}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
