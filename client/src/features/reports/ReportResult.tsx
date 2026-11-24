import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ks/Layout";
import { fmtNum } from "@/lib/format";
import { useThemeTokens } from "@/hooks/useThemeTokens";
import { formatCell, type ReportConfig, type ReportData } from "./model";
import { exportTable } from "./exportSheet";

const PALETTE_TOKENS = [
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-5",
  "--chart-4",
  "--ks-muted",
  "--ks-red-strong",
  "--ks-blue",
  "--ks-ink-2",
  "--ks-orange",
  "--ks-accent-ink",
] as const;
const CHART_TOKENS = [...PALETTE_TOKENS, "--ks-rule", "--ks-paper"] as const;

function recordLink(row: Record<string, unknown>, config?: ReportConfig) {
  const id = Number(row.id),
    pid = Number(row._projectId);
  if (!id || !config) return null;
  if (config.source === "jobs") return `/jobs/${id}`;
  if (config.source === "tasks" && pid) return `/jobs/${pid}/tasks?task=${id}`;
  if (config.source === "deliveries" && pid)
    return `/jobs/${pid}/deliveries/${id}`;
  if (config.source === "logs" && config.appKey)
    return pid ? `/jobs/${pid}/logs/${config.appKey}/${id}` : `/bids/${id}`;
  if (config.source === "bids") return `/bids/${id}`;
  if (config.source === "drawings" && pid)
    return `/jobs/${pid}/drawings?view=${id}${row._revision != null ? `&rev=${Number(row._revision)}` : ""}`;
  return null;
}
export function ReportResult({
  result,
  config,
  compact = false,
}: {
  result: ReportData;
  config?: ReportConfig;
  compact?: boolean;
}) {
  const colors = useThemeTokens(CHART_TOKENS);
  const palette = PALETTE_TOKENS.map(name => colors[name]);
  const [page, setPage] = useState(0);
  const pageSize = compact ? 12 : 100;
  useEffect(() => setPage(0), [result]);
  const pages = Math.max(1, Math.ceil(result.rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const metricColumn =
    result.metricColumn ??
    result.columns.find(c => c.key === config?.metric?.field);
  const metricFormat = (value: number | null) =>
    value == null
      ? "—"
      : metricColumn
        ? formatCell(value, metricColumn)
        : fmtNum(value, Number.isInteger(value) ? 0 : 2);
  const table = exportTable({ ...result, summary: undefined });
  if (result.output === "kpi" && result.kpi) {
    const statusColor = {
      green: "var(--ks-green)",
      amber: "var(--ks-amber)",
      red: "var(--ks-red)",
      neutral: "var(--ks-muted)",
    }[result.kpi.status];
    return (
      <div className={compact ? "p-4" : "p-6"}>
        <div className="text-sm text-muted-foreground">
          {metricColumn?.label ?? "Records"}
        </div>
        <div
          className={`num mt-2 font-semibold ${compact ? "text-3xl" : "text-5xl"}`}
        >
          {result.kpi.value == null ? "—" : metricFormat(result.kpi.value)}
        </div>
        <div className="mt-3 flex items-center gap-2 text-sm">
          <span
            className="size-2.5 rounded-full"
            style={{ background: statusColor }}
          />
          <span>{result.kpi.label}</span>
        </div>
        {result.kpi.target != null && (
          <div className="mt-1 text-xs text-muted-foreground">
            Target: {metricFormat(result.kpi.target)}
          </div>
        )}
        <div className="mt-3 text-xs text-muted-foreground">
          {fmtNum(result.totalRows)} matching records
          {result.truncated ? " · Result capped" : ""}
        </div>
      </div>
    );
  }
  if (
    !result.totalRows ||
    (!["table", "pivot", "stacked"].includes(result.output) &&
      !result.series?.length &&
      !result.stacked?.rows.length)
  )
    return (
      <EmptyState
        title="No matching records"
        body="Adjust the source or filters to include records."
        className="py-8"
      />
    );
  if (result.output === "table" || result.output === "pivot")
    return (
      <div>
        {result.summary && (
          <div className="border-b border-[var(--ks-rule)] p-3 text-sm">
            <strong>{result.summary.column.label}</strong>{" "}
            <span className="num ml-2">
              {formatCell(result.summary.value, result.summary.column)}
            </span>
            <span className="ml-2 text-xs text-muted-foreground">
              {result.summary.agg} · all matching records
            </span>
          </div>
        )}
        {!!result.groups?.length && !config?.subtotals && (
          <div className="flex max-h-40 flex-wrap gap-2 overflow-auto border-b border-[var(--ks-rule)] p-3">
            {result.groups.map(g => (
              <div
                key={g.key}
                className="border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-2 py-1 text-xs"
              >
                <strong>{g.label}</strong>
                <span className="num ml-2">{fmtNum(g.count)} records</span>
                {Object.entries(g.totals).map(([key, value]) => {
                  const c = result.columns.find(x => x.key === key);
                  return c ? (
                    <span key={key} className="ml-3">
                      {c.label}:{" "}
                      <span className="num">{formatCell(value, c)}</span>
                    </span>
                  ) : null;
                })}
              </div>
            ))}
          </div>
        )}
        <div
          className="overflow-auto"
          style={{ maxHeight: compact ? 360 : 620 }}
        >
          <table className="ks-table">
            <thead>
              <tr>
                {table.columns.map(c => (
                  <th
                    key={c.key}
                    className={
                      ["number", "currency", "percent"].includes(c.type)
                        ? "text-right"
                        : ""
                    }
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows
                .slice(current * pageSize, (current + 1) * pageSize)
                .map((row, i) => {
                  const link = recordLink(row, config);
                  return (
                    <tr
                      key={i}
                      className={
                        row._rowType ? "font-semibold bg-[var(--ks-bone)]" : ""
                      }
                    >
                      {table.columns.map((c, j) => (
                        <td
                          key={c.key}
                          className={
                            ["number", "currency", "percent"].includes(c.type)
                              ? "right num"
                              : c.type === "date"
                                ? "num whitespace-nowrap"
                                : ""
                          }
                        >
                          {j ===
                            (table.columns[0]?.key === "_totalLabel" ? 1 : 0) &&
                          link ? (
                            <Link
                              href={link}
                              className="font-medium hover:text-[var(--ks-accent-ink)] hover:underline"
                            >
                              {formatCell(row[c.key], c)}
                            </Link>
                          ) : (
                            formatCell(row[c.key], c)
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ks-rule)] px-3 py-2 text-xs text-muted-foreground">
          <span className="num">
            {fmtNum(result.rows.length)} shown / {fmtNum(result.totalRows)}{" "}
            matching
            {result.detailsTruncated
              ? " · Details truncated; summaries include all matches"
              : result.truncated
                ? " · Result capped"
                : ""}
          </span>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={!current}
                onClick={() => setPage(current - 1)}
              >
                Previous
              </Button>
              <span className="num">
                {current + 1} / {pages}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={current >= pages - 1}
                onClick={() => setPage(current + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  const series = result.series ?? [];
  const lineData = result.stacked?.rows ?? series;
  const tooltip = (
    <Tooltip
      formatter={(value: number) => [
        metricFormat(value),
        config?.metric?.agg === "count"
          ? "Records"
          : (metricColumn?.label ?? "Value"),
      ]}
      labelStyle={{ color: "var(--ks-ink)" }}
      itemStyle={{ color: "var(--ks-ink-2)" }}
      cursor={{ fill: "var(--ks-gray-soft)", stroke: "var(--ks-muted)" }}
      contentStyle={{
        background: "var(--popover)",
        color: "var(--popover-foreground)",
        border: "1px solid var(--ks-rule)",
        borderRadius: 3,
        fontSize: 12,
      }}
    />
  );
  return (
    <div className="px-3 pt-3">
      <div
        role="img"
        aria-label={`${result.output} report chart, ${series.length} groups`}
        className="w-full"
        style={{ height: compact ? 260 : 360 }}
      >
        <ResponsiveContainer width="100%" height="100%">
          {result.output === "stacked" ? (
            <BarChart
              data={result.stacked?.rows ?? []}
              margin={{ top: 8, right: 12, left: 0, bottom: 12 }}
            >
              <CartesianGrid stroke={colors["--ks-rule"]} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                minTickGap={12}
              />
              <YAxis
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                width={60}
              />
              {tooltip}
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {(result.stacked?.keys ?? []).map((s, i) => (
                <Bar
                  key={s.key}
                  dataKey={s.key}
                  name={s.label}
                  stackId="metric"
                  fill={palette[i % palette.length]}
                  maxBarSize={48}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          ) : result.output === "pie" ? (
            <PieChart>
              <Pie
                data={series}
                dataKey="value"
                nameKey="label"
                innerRadius={compact ? 45 : 65}
                outerRadius={compact ? 80 : 110}
                paddingAngle={1}
                stroke={colors["--ks-paper"]}
                isAnimationActive={false}
              >
                {series.map((s, i) => (
                  <Cell key={s.label} fill={palette[i % palette.length]} />
                ))}
              </Pie>
              {tooltip}
              <Legend
                wrapperStyle={{ fontSize: 11 }}
                formatter={value => (
                  <span className="text-[var(--ks-ink-2)]">{value}</span>
                )}
              />
            </PieChart>
          ) : result.output === "line" ? (
            <LineChart
              data={lineData}
              margin={{ top: 8, right: 12, left: 0, bottom: 12 }}
            >
              <CartesianGrid stroke={colors["--ks-rule"]} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                width={60}
              />
              {tooltip}
              {result.stacked ? (
                <Legend wrapperStyle={{ fontSize: 11 }} />
              ) : null}
              {result.stacked ? (
                result.stacked.keys.map((s, i) => (
                  <Line
                    key={s.key}
                    dataKey={s.key}
                    name={s.label}
                    stroke={palette[i % palette.length]}
                    strokeWidth={2}
                    dot={lineData.length < 30}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                ))
              ) : (
                <Line
                  dataKey="value"
                  name={metricColumn?.label ?? "Records"}
                  stroke={colors["--chart-1"]}
                  strokeWidth={2}
                  dot={series.length < 30}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          ) : (
            <BarChart
              data={series}
              margin={{ top: 8, right: 12, left: 0, bottom: 12 }}
            >
              <CartesianGrid stroke={colors["--ks-rule"]} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                minTickGap={12}
              />
              <YAxis
                tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
                width={60}
              />
              {tooltip}
              <Bar
                dataKey="value"
                name={metricColumn?.label ?? "Records"}
                fill={colors["--chart-2"]}
                maxBarSize={48}
                isAnimationActive={false}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <div className="num border-t border-[var(--ks-rule)] py-2 text-[11px] text-muted-foreground">
        {fmtNum(result.totalRows)} matching records
        {result.truncated && " · Result capped"}
      </div>
    </div>
  );
}
export default ReportResult;
