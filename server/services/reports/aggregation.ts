import type { ReportConfig, ReportRunParams } from "../../../drizzle/schema";
import {
  REPORT_ROW_CAP,
  REPORT_SOURCES,
  type ColumnDef,
  type SourceKey,
} from "../../../shared/reports";
import { applyFilters, sortRows } from "../../../shared/filters";

export type ReportResult = {
  output: ReportConfig["output"];
  columns: ColumnDef[];
  rows: Record<string, unknown>[];
  totalRows: number;
  truncated: boolean;
  detailsTruncated?: boolean;
  groups?: {
    key: string;
    label: string;
    count: number;
    totals: Record<string, number>;
  }[];
  series?: { label: string; value: number | null }[];
  summary?: { value: number | null; column: ColumnDef; agg: string };
  metricColumn?: ColumnDef;
  kpi?: {
    value: number | null;
    target?: number;
    status: "green" | "amber" | "red" | "neutral";
    label: string;
  };
  stacked?: {
    keys: { key: string; label: string }[];
    rows: Record<string, unknown>[];
  };
};
export function bucketOf(
  value: unknown,
  bucket: "day" | "week" | "month"
): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value))
    return null;
  const day = value.slice(0, 10);
  const t = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== day)
    return null;
  if (bucket === "day") return day;
  if (bucket === "month") return day.slice(0, 7);
  return new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function labelOf(value: unknown, col?: ColumnDef): string {
  if (value == null || value === "") return "(blank)";
  if (Array.isArray(value)) return value.map(v => labelOf(v, col)).join(", ");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return col?.options?.[String(value)] ?? String(value);
}
/** Null values (including masked money) never contribute a zero or a count. */
export function aggregate(values: unknown[], agg: string): number | null {
  if (agg === "count") return values.filter(v => v != null && v !== "").length;
  const nums = values
    .filter(v => v != null && v !== "")
    .map(Number)
    .filter(Number.isFinite);
  if (!nums.length) return null;
  if (agg === "sum") return nums.reduce((a, b) => a + b, 0);
  if (agg === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (agg === "min") return Math.min(...nums);
  if (agg === "max") return Math.max(...nums);
  return nums.length;
}
export function kpiStatus(
  value: number | null,
  options: ReportConfig["kpi"] = {}
): NonNullable<ReportResult["kpi"]> {
  const target = options.target;
  if (value == null)
    return { value, target, status: "neutral", label: "Not available" };
  if (target == null) return { value, status: "neutral", label: "No target" };
  const high = options.higherIsBetter !== false;
  const tolerance = (Math.abs(target) * (options.amberPct ?? 10)) / 100;
  const met = high ? value >= target : value <= target;
  const near = high ? value >= target - tolerance : value <= target + tolerance;
  return {
    value,
    target,
    status: met ? "green" : near ? "amber" : "red",
    label: met ? "Target met" : near ? "Near target" : "Off target",
  };
}
export function applyRunParams<T extends Record<string, unknown>>(
  rows: T[],
  cfg: ReportConfig,
  columns: ColumnDef[],
  params?: ReportRunParams,
  visibleIds?: readonly number[]
): T[] {
  if (!params) return rows;
  const allowed = visibleIds ? new Set(visibleIds) : undefined;
  const jobs = params.projectIds
    ? new Set(params.projectIds.filter(id => !allowed || allowed.has(id)))
    : undefined;
  const field =
    cfg.params?.dateField ||
    REPORT_SOURCES[cfg.source as SourceKey]?.defaultDateColumn ||
    columns.find(c => c.type === "date")?.key;
  // Invalid explicit date fields fail closed, rather than silently ignoring the range.
  const dateValid =
    field && columns.some(c => c.key === field && c.type === "date");
  return rows.filter(r => {
    if (jobs && !jobs.has(Number(r._projectId))) return false;
    if (params.from || params.to) {
      const value = r[field!];
      if (!dateValid || (typeof value !== "string" && !(value instanceof Date)))
        return false;
      const day =
        value instanceof Date
          ? Number.isFinite(value.getTime())
            ? value.toISOString().slice(0, 10)
            : ""
          : String(value).slice(0, 10);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(`${day}T00:00:00Z`))
      )
        return false;
      if (params.from && day < params.from) return false;
      if (params.to && day > params.to) return false;
    }
    return true;
  });
}

/** Validate every operational reference before reading any row value. */
export function validateReportFields(
  cfg: ReportConfig,
  columns: ColumnDef[]
): void {
  const catalog = new Map(columns.map(c => [c.key, c]));
  const references = [
    cfg.metric?.field,
    cfg.groupBy,
    cfg.seriesBy,
    ...(cfg.sort ?? []).map(s => s.field),
    ...(cfg.filters ?? []).map(f => f.field),
  ];
  for (const field of references) {
    if (field !== undefined && !catalog.has(field))
      throw new Error(`Unknown or unavailable report field: ${field}`);
  }
  if (cfg.metric && cfg.metric.agg !== "count") {
    const column = cfg.metric.field ? catalog.get(cfg.metric.field) : undefined;
    if (!column || !["number", "currency", "percent"].includes(column.type))
      throw new Error(
        `Report metric ${cfg.metric.agg} requires a numeric field`
      );
  }
}

/** Aggregation receives already permission-masked rows; it has no database dependencies. */
export function aggregateReport(
  input: Record<string, unknown>[],
  cfg: ReportConfig,
  allCols: ColumnDef[],
  today: string
): ReportResult {
  validateReportFields(cfg, allCols);
  const known = new Set(allCols.map(c => c.key));
  let rows = applyFilters(input, cfg.filters ?? [], today);
  const totalRows = rows.length;
  const truncated = false;
  if (cfg.sort?.length) rows = sortRows(rows, cfg.sort);
  const colKeys = (
    cfg.columns?.length
      ? cfg.columns
      : REPORT_SOURCES[cfg.source as SourceKey].defaultColumns
  ).filter(k => known.has(k));
  const columns = colKeys.map(k => allCols.find(c => c.key === k)!);
  const groupCol = allCols.find(c => c.key === cfg.groupBy);
  const metric = cfg.metric ?? { agg: "count" };
  const sourceMetricColumn = allCols.find(c => c.key === metric.field);
  const metricColumn =
    metric.agg === "count" && sourceMetricColumn
      ? {
          ...sourceMetricColumn,
          type: "number" as const,
          label: `Count of ${sourceMetricColumn.label}`,
        }
      : sourceMetricColumn;
  const val = (r: Record<string, unknown>) =>
    metric.field ? r[metric.field] : 1;
  const group = (r: Record<string, unknown>, c: ColumnDef) =>
    labelOf(
      c.type === "date"
        ? bucketOf(r[c.key], cfg.dateBucket ?? "week")
        : r[c.key],
      c
    );
  const base = {
    output: cfg.output,
    columns,
    rows: [],
    totalRows,
    truncated,
    metricColumn,
  } satisfies ReportResult;
  if (cfg.output === "kpi")
    return {
      ...base,
      kpi: kpiStatus(aggregate(rows.map(val), metric.agg), cfg.kpi),
    };
  if (cfg.output === "table") {
    const shown = rows.slice(
      0,
      Math.min(cfg.limit ?? REPORT_ROW_CAP, REPORT_ROW_CAP)
    );
    const project = (r: Record<string, unknown>) =>
      Object.fromEntries([
        ...["id", "_projectId", "_revision"].map(k => [k, r[k]]),
        ...colKeys.map(k => [k, r[k]]),
      ]);
    const numeric = columns.filter(
      c => ["number", "currency"].includes(c.type) && c.key !== "id"
    );
    const totalRow = (
      list: Record<string, unknown>[],
      label: string,
      type: string
    ) => {
      const o: Record<string, unknown> = { _rowType: type, _label: label };
      for (const c of numeric)
        o[c.key] = aggregate(
          list.map(r => r[c.key]),
          "sum"
        );
      return o;
    };
    const grouped = new Map<string, Record<string, unknown>[]>();
    const shownSet = new Set(shown);
    if (groupCol)
      for (const r of rows) {
        const key = group(r, groupCol);
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push(r);
      }
    const groups = Array.from(grouped, ([key, list]) => ({
      key,
      label: key,
      count: list.length,
      totals: Object.fromEntries(
        numeric
          .map(c => [
            c.key,
            aggregate(
              list.map(r => r[c.key]),
              "sum"
            ),
          ])
          .filter((e): e is [string, number] => e[1] != null)
      ),
    }));
    let outRows = shown.map(project);
    if (cfg.subtotals) {
      const secondCol = allCols.find(
        c => c.key === cfg.seriesBy && c.key !== groupCol?.key
      );
      if (groupCol)
        outRows = Array.from(grouped)
          .sort(([a], [b]) => a.localeCompare(b))
          .flatMap(([key, list]) => {
            if (!secondCol)
              return [
                ...list.filter(r => shownSet.has(r)).map(project),
                totalRow(list, `${key} subtotal`, "subtotal"),
              ];
            const second = new Map<string, Record<string, unknown>[]>();
            for (const r of list) {
              const sk = group(r, secondCol);
              if (!second.has(sk)) second.set(sk, []);
              second.get(sk)!.push(r);
            }
            return [
              ...Array.from(second)
                .sort(([a], [b]) => a.localeCompare(b))
                .flatMap(([sk, sub]) => [
                  ...sub.filter(r => shownSet.has(r)).map(project),
                  totalRow(sub, `${key} / ${sk} subtotal`, "subtotal"),
                ]),
              totalRow(list, `${key} subtotal`, "subtotal"),
            ];
          });
      outRows.push(totalRow(rows, "Grand total", "total"));
    }
    const summary =
      cfg.metric && metricColumn
        ? {
            value: aggregate(rows.map(val), metric.agg),
            column: metricColumn,
            agg: metric.agg,
          }
        : undefined;
    return {
      ...base,
      rows: outRows,
      groups,
      summary,
      detailsTruncated: shown.length < totalRows,
      truncated: shown.length < totalRows,
    };
  }
  const comparisonLine =
    cfg.output === "line" &&
    groupCol?.type === "date" &&
    cfg.seriesBy &&
    cfg.seriesBy !== groupCol.key;
  if (cfg.output === "stacked" || cfg.output === "pivot" || comparisonLine) {
    const rcol =
      cfg.output === "line"
        ? groupCol?.type === "date"
          ? groupCol
          : allCols.find(c => c.type === "date")
        : (groupCol ?? allCols[0]);
    if (!rcol) return { ...base, series: [] };
    const scol =
      allCols.find(c => c.key === cfg.seriesBy) ??
      allCols.find(c => c.type === "date" && c.key !== rcol.key) ??
      rcol;
    const matrix = new Map<string, Map<string, unknown[]>>();
    const columnValues = new Map<string, unknown[]>();
    const rowValues = new Map<string, unknown[]>();
    for (const r of rows) {
      if (
        cfg.output === "line" &&
        bucketOf(r[rcol.key], cfg.dateBucket ?? "week") == null
      )
        continue;
      const rk = group(r, rcol),
        sk = group(r, scol);
      if (!matrix.has(rk)) matrix.set(rk, new Map());
      if (!matrix.get(rk)!.has(sk)) matrix.get(rk)!.set(sk, []);
      matrix.get(rk)!.get(sk)!.push(val(r));
      if (!columnValues.has(sk)) columnValues.set(sk, []);
      if (!rowValues.has(rk)) rowValues.set(rk, []);
      columnValues.get(sk)!.push(val(r));
      rowValues.get(rk)!.push(val(r));
    }
    // Bound width and stored JSON size. Never conflate undisplayed categories into averages.
    const allKeys = [...columnValues.keys()].sort();
    const keys = allKeys
      .slice(0, 100)
      .map((label, i) => ({ key: `s${i}`, label }));
    const allRows = [...matrix.keys()].sort();
    const matrixRows = allRows.slice(0, 2000).map(label => {
      const r: Record<string, unknown> = { label };
      for (const k of keys)
        r[k.key] = matrix.get(label)!.has(k.label)
          ? aggregate(matrix.get(label)!.get(k.label)!, metric.agg)
          : metricColumn?.financial || cfg.output === "line"
            ? null
            : 0;
      r.total = aggregate(rowValues.get(label)!, metric.agg);
      return r;
    });
    const limited =
      truncated ||
      allKeys.length > keys.length ||
      allRows.length > matrixRows.length;
    if (cfg.output === "line" && cfg.cumulative) {
      for (const k of keys) {
        let running = 0;
        for (const r of matrixRows)
          if (r[k.key] != null) r[k.key] = running += Number(r[k.key]);
      }
    }
    if (cfg.output === "stacked" || cfg.output === "line")
      return {
        ...base,
        truncated: limited,
        stacked: { keys, rows: matrixRows },
      };
    const type = metricColumn?.type ?? "number";
    const matrixCols: ColumnDef[] = [
      { key: "label", label: rcol.label, type: "text" },
      ...keys.map(k => ({ ...k, type })),
      { key: "total", label: "Total", type },
    ];
    const total: Record<string, unknown> = {
      label: "Grand total",
      _rowType: "total",
      total: aggregate(rows.map(val), metric.agg),
    };
    for (const k of keys)
      total[k.key] = aggregate(columnValues.get(k.label)!, metric.agg);
    return {
      ...base,
      columns: matrixCols,
      rows: [...matrixRows, total],
      truncated: limited,
    };
  }
  const gcol =
    cfg.output === "line"
      ? groupCol?.type === "date"
        ? groupCol
        : allCols.find(c => c.type === "date")
      : (groupCol ?? allCols.find(c => c.type === "enum") ?? allCols[0]);
  if (!gcol) return { ...base, series: [] };
  const map = new Map<string, unknown[]>();
  for (const r of rows) {
    if (
      cfg.output === "line" &&
      bucketOf(r[gcol.key], cfg.dateBucket ?? "week") == null
    )
      continue;
    const key = group(r, gcol);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(val(r));
  }
  let series = [...map].map(([label, values]) => ({
    label,
    value: aggregate(values, metric.agg),
  }));
  series.sort(
    gcol.type === "date"
      ? (a, b) => a.label.localeCompare(b.label)
      : (a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity)
  );
  if (cfg.output === "line" && cfg.cumulative) {
    let run = 0;
    series = series.map(s => ({
      ...s,
      value: s.value == null ? null : (run += s.value),
    }));
  }
  if (cfg.output === "pie" && series.length > 12)
    series = [
      ...series.slice(0, 11),
      {
        label: "Other",
        value: aggregate(
          series.slice(11).map(s => s.value),
          "sum"
        ),
      },
    ];
  return { ...base, series };
}
