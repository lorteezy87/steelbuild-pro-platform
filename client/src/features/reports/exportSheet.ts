import type { ColumnDef } from "../../../../shared/reports";
import type { ReportResult } from "../../../../server/services/reports/aggregation";
export type SheetCell = string | number | boolean | Date | null;
export type ExportSheet = {
  name: string;
  fileBase: string;
  columns: (ColumnDef & { format?: string })[];
  rows: { cells: SheetCell[]; bold: boolean }[];
};
/** Whitespace/control prefixes must not hide spreadsheet formula markers. */
export function spreadsheetText(text: string): string {
  return /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@-])/u.test(text)
    ? `'${text}`
    : text;
}
export function csvCell(value: unknown): string {
  const text =
    value == null
      ? ""
      : value instanceof Date
        ? value.toISOString().slice(0, 10)
        : Array.isArray(value)
          ? value.join(", ")
          : String(value);
  const safe = typeof value === "number" ? text : spreadsheetText(text);
  return `"${safe.replaceAll('"', '""')}"`;
}
export function buildExportCsv(result: ReportResult): string {
  const table = exportTable(result);
  return [
    table.columns.map(c => csvCell(c.label)).join(","),
    ...table.rows.map(r => table.columns.map(c => csvCell(r[c.key])).join(",")),
  ].join("\r\n");
}
export function exportTable(result: ReportResult): {
  columns: ColumnDef[];
  rows: Record<string, unknown>[];
} {
  if (result.output === "kpi")
    return {
      columns: [
        {
          key: "value",
          label: result.metricColumn?.label ?? "Value",
          type: result.metricColumn?.type ?? "number",
        },
        {
          key: "target",
          label: "Target",
          type: result.metricColumn?.type ?? "number",
        },
        { key: "label", label: "Status", type: "text" },
      ],
      rows: [result.kpi ?? { value: null }],
    };
  if (result.output === "line" && result.stacked)
    return {
      columns: [
        { key: "label", label: "Week", type: "text" },
        ...result.stacked.keys.map(k => ({
          ...k,
          type: result.metricColumn?.type ?? "number",
        })),
      ],
      rows: result.stacked.rows,
    };
  if (result.output === "stacked")
    return {
      columns: [
        { key: "label", label: "Group", type: "text" },
        ...(result.stacked?.keys ?? []).map(k => ({
          ...k,
          type: result.metricColumn?.type ?? "number",
        })),
        {
          key: "total",
          label: "Total",
          type: result.metricColumn?.type ?? "number",
        },
      ],
      rows: result.stacked?.rows ?? [],
    };
  if (["bar", "line", "pie"].includes(result.output))
    return {
      columns: [
        { key: "label", label: "Group", type: "text" },
        {
          key: "value",
          label: result.metricColumn?.label ?? "Records",
          type: result.metricColumn?.type ?? "number",
        },
      ],
      rows: result.series ?? [],
    };
  const columns = [...result.columns];
  const rows = [...result.rows];
  if (result.summary) {
    const { column, agg, value } = result.summary;
    if (!columns.some(c => c.key === column.key)) columns.push(column);
    rows.push({
      _rowType: "summary",
      _label: `${column.label} (${agg})`,
      [column.key]: value,
    });
  }
  // A separate text column keeps numeric/date/boolean first columns intact in every layout.
  if (rows.some(r => r._label)) {
    columns.unshift({
      key: "_totalLabel",
      label: "Summary / subtotal",
      type: "text",
    });
    return {
      columns,
      rows: rows.map(r => ({ ...r, _totalLabel: r._label ?? null })),
    };
  }
  return { columns, rows };
}
export function buildExportSheet(
  result: ReportResult,
  reportName: string,
  date = new Date().toISOString().slice(0, 10)
): ExportSheet {
  const table = exportTable(result);
  const name =
    `${reportName} ${date}`
      .replace(/[\\/?*\[\]:]/g, " ")
      .replace(/^'+|'+$/g, "")
      .trim()
      .slice(0, 31) || "Report";
  const fileBase = `${reportName.replace(/[^\p{L}\p{N} _-]/gu, "_").trim() || "report"} ${date}`;
  const columns = table.columns.map(c => ({
    ...c,
    label: spreadsheetText(c.label),
    format:
      c.type === "currency"
        ? '"$"#,##0.00;[Red]("$"#,##0.00)'
        : c.type === "date"
          ? "yyyy-mm-dd"
          : c.type === "percent"
            ? '0.0"%"'
            : c.type === "number"
              ? "#,##0.##"
              : undefined,
  }));
  const rows = table.rows.map(row => ({
    bold: !!row._rowType,
    cells: columns.map((c): SheetCell => {
      const v = row[c.key];
      if (v == null || v === "") return null;
      if (["number", "currency", "percent"].includes(c.type))
        return Number.isFinite(Number(v)) ? Number(v) : null;
      if (c.type === "date") {
        if (v instanceof Date)
          return Number.isFinite(v.getTime()) ? new Date(v.getTime()) : null;
        const day = String(v).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          const date = new Date(`${day}T00:00:00Z`);
          return Number.isFinite(date.getTime()) &&
            date.toISOString().slice(0, 10) === day
            ? date
            : null;
        }
      }
      if (c.type === "boolean") return Boolean(v);
      // ExcelJS strings never become formulas (no {formula: ...} values are emitted).
      return spreadsheetText(
        c.options?.[String(v)] ?? (Array.isArray(v) ? v.join(", ") : String(v))
      );
    }),
  }));
  return { name, fileBase, columns, rows };
}
