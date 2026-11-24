import type { ReportResult } from "./aggregation";

export const SNAPSHOT_ROW_CAP = 2000;
export const SNAPSHOT_COLUMN_CAP = 100;
export const SNAPSHOT_BYTE_CAP = 1_000_000;

/** Bound both dimensions and actual UTF-8 JSON bytes, including large custom-field text. */
export function capSnapshot(result: ReportResult): ReportResult {
  let changed = false;
  const cap = <T>(items: T[] | undefined, limit: number) => {
    if (items && items.length > limit) changed = true;
    return items?.slice(0, limit);
  };
  let columns = cap(result.columns, SNAPSHOT_COLUMN_CAP)!;
  const totalColumn = result.columns.find(c => c.key === "total");
  if (totalColumn && !columns.some(c => c.key === "total"))
    columns = [...columns.slice(0, -1), totalColumn];
  const keys = cap(result.stacked?.keys, SNAPSHOT_COLUMN_CAP);
  const rowKeys = new Set([
    ...columns.map(c => c.key),
    "id",
    "_projectId",
    "_revision",
    "_rowType",
    "_label",
  ]);
  const stackKeys = new Set([
    "label",
    "total",
    ...(keys ?? []).map(k => k.key),
  ]);
  const project = (row: Record<string, unknown>, allowed: Set<string>) =>
    Object.fromEntries(Object.entries(row).filter(([k]) => allowed.has(k)));
  const out: ReportResult = {
    ...result,
    columns,
    rows: cap(result.rows, SNAPSHOT_ROW_CAP)!.map(row => project(row, rowKeys)),
    groups: cap(result.groups, SNAPSHOT_ROW_CAP),
    series: cap(result.series, SNAPSHOT_ROW_CAP),
    stacked: result.stacked
      ? {
          keys: keys!,
          rows: cap(result.stacked.rows, SNAPSHOT_ROW_CAP)!.map(row =>
            project(row, stackKeys)
          ),
        }
      : undefined,
  };
  // Do not silently trim content within a cell: remove records instead, and mark partial.
  const size = () => Buffer.byteLength(JSON.stringify(out), "utf8");
  while (size() > SNAPSHOT_BYTE_CAP) {
    changed = true;
    if (out.groups?.length)
      out.groups = out.groups.slice(0, Math.floor(out.groups.length / 2));
    else if (out.rows.length)
      out.rows = out.rows.slice(0, Math.floor(out.rows.length / 2));
    else if (out.stacked?.rows.length)
      out.stacked.rows = out.stacked.rows.slice(
        0,
        Math.floor(out.stacked.rows.length / 2)
      );
    else if (out.series?.length)
      out.series = out.series.slice(0, Math.floor(out.series.length / 2));
    else {
      // Defensive fallback for an unusually large dynamic column catalog/metadata.
      out.columns = [];
      out.stacked = out.stacked ? { keys: [], rows: [] } : undefined;
      out.metricColumn = undefined;
      out.summary = undefined;
      out.kpi = out.kpi ? { ...out.kpi, label: "Partial snapshot" } : undefined;
      break;
    }
  }
  out.truncated = result.truncated || changed;
  return out;
}
