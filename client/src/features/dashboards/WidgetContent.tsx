import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { EmptyState } from "@/components/ks/Layout";
import { ReportResult } from "@/features/reports/ReportResult";
import type { ReportConfig, ReportData } from "@/features/reports/model";
import {
  fmtDate,
  fmtDateTime,
  fmtHours,
  fmtMoney,
  fmtNum,
  fmtPct,
  fmtTons,
} from "@/lib/format";
import {
  BUILTIN_WIDGETS,
  KPI_MEASURES,
  KPI_STATUS_LABELS,
  type WidgetUnit,
} from "@shared/dashboardWidgets";
import type { RenderedDashboardWidget } from "../../../../server/services/dashboardWidgets";

export const WIDGET_SPANS = {
  sm: "md:col-span-3",
  md: "md:col-span-6",
  lg: "md:col-span-9",
  full: "md:col-span-12",
};
export const WIDGET_COLUMNS = { sm: 3, md: 6, lg: 9, full: 12 };
export function widgetTitle(
  w: Pick<RenderedDashboardWidget, "title" | "type" | "config" | "report">
) {
  if (w.title) return w.title;
  if (w.type === "note") return "Notes";
  if (w.type === "builtin")
    return (
      BUILTIN_WIDGETS[w.config?.key as keyof typeof BUILTIN_WIDGETS]?.label ??
      "Steel widget"
    );
  if (w.type === "kpi")
    return (
      KPI_MEASURES[w.config?.measure as keyof typeof KPI_MEASURES]?.label ??
      w.report?.name ??
      "KPI"
    );
  return w.report?.name ?? "Saved report";
}
export function formatWidgetValue(value: unknown, unit?: WidgetUnit): string {
  if (value == null) return "—";
  switch (unit) {
    case "money":
      return fmtMoney(Number(value));
    case "tons":
      return fmtTons(Number(value));
    case "hours":
      return fmtHours(Number(value));
    case "percent":
      return fmtPct(Number(value));
    case "number":
      return fmtNum(Number(value), Number.isInteger(Number(value)) ? 0 : 2);
    case "date":
      return fmtDate(String(value));
    case "datetime":
      return fmtDateTime(value instanceof Date ? value : String(value));
    default:
      return String(value)
        .replaceAll("at_risk", "At risk")
        .replaceAll("late", "Late")
        .replaceAll("blocked", "Blocked")
        .replaceAll("delayed", "Delayed");
  }
}
const statusColors = {
  green: "var(--ks-green)",
  amber: "var(--ks-orange)",
  red: "var(--ks-red-strong)",
  neutral: "var(--ks-muted)",
};
export function WidgetContent({
  widget: w,
  print = false,
}: {
  widget: RenderedDashboardWidget;
  print?: boolean;
}) {
  if (w.error)
    return (
      <div className="p-5 text-sm text-[var(--ks-muted)]" role="status">
        {w.error}
      </div>
    );
  if (w.type === "note")
    return (
      <p className="whitespace-pre-wrap break-words p-4 text-sm">
        {String(w.config?.text ?? "") || "No notes yet."}
      </p>
    );
  if (w.result)
    return (
      <div className={print ? "dashboard-report-print" : ""}>
        <ReportResult
          compact
          result={w.result as ReportData}
          config={w.report?.config as ReportConfig | undefined}
        />
      </div>
    );
  const data = w.data;
  if (!data) return <EmptyState title="No data" className="py-6" />;
  if (data.kind === "kpi")
    return (
      <div className="space-y-3 p-5">
        <div className="num text-3xl font-semibold text-[var(--ks-ink)]">
          {formatWidgetValue(data.value, data.unit)}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            aria-hidden="true"
            className="size-2 rounded-full"
            style={{ backgroundColor: statusColors[data.status] }}
          />
          {data.value === null
            ? "Metric unavailable"
            : KPI_STATUS_LABELS[data.status]}
        </div>
        {data.target !== undefined && (
          <div className="text-xs text-[var(--ks-muted)]">
            Target {formatWidgetValue(data.target, data.unit)}
          </div>
        )}
      </div>
    );
  if (data.kind === "table")
    return data.rows.length ? (
      <div className={print ? "" : "overflow-x-auto"}>
        <table className={print ? "ks-print-table" : "ks-table"}>
          <thead>
            <tr>
              {data.columns.map(c => (
                <th key={c.key}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r, i) => (
              <tr key={String(r.id ?? i)}>
                {data.columns.map(c => (
                  <td
                    key={c.key}
                    className={
                      ["money", "number", "percent", "tons", "hours"].includes(
                        c.unit ?? ""
                      )
                        ? "num"
                        : ""
                    }
                  >
                    {formatWidgetValue(r[c.key], c.unit)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {data.total > data.rows.length && (
          <p className="px-3 py-2 text-xs text-[var(--ks-muted)]">
            {fmtNum(data.rows.length)} shown of {fmtNum(data.total)} matching
            records
          </p>
        )}
      </div>
    ) : (
      <EmptyState title="No matching items" className="py-6" />
    );
  const points = data.kind === "tons" ? data.points : data.series;
  if (!points.length)
    return <EmptyState title="No matching records" className="py-6" />;
  const chart =
    data.kind === "tons" ? (
      <LineChart
        data={data.points}
        margin={{ top: 5, right: 12, bottom: 5, left: 0 }}
      >
        <CartesianGrid stroke="var(--ks-rule)" vertical={false} />
        <XAxis
          dataKey="week"
          tickFormatter={value => fmtDate(String(value))}
          tick={{ fontSize: 12 }}
          minTickGap={20}
        />
        <YAxis tick={{ fontSize: 12 }} width={48} />
        <Tooltip
          formatter={(v: number) => fmtTons(v)}
          labelFormatter={v => fmtDate(String(v))}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line
          name="Planned"
          dataKey="planned"
          stroke="var(--ks-muted)"
          strokeDasharray="4 3"
          dot={false}
          isAnimationActive={false}
        />
        <Line
          name="Erected"
          dataKey="erected"
          stroke="var(--ks-accent-ink)"
          strokeWidth={2}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    ) : (
      <BarChart
        data={data.series}
        margin={{ top: 5, right: 10, bottom: 10, left: 0 }}
      >
        <CartesianGrid stroke="var(--ks-rule)" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 12 }} minTickGap={4} />
        <YAxis tick={{ fontSize: 12 }} width={52} />
        <Tooltip formatter={(v: number) => formatWidgetValue(v, data.unit)} />
        <Bar
          dataKey="value"
          name="Value"
          fill="var(--ks-accent-ink)"
          maxBarSize={42}
          isAnimationActive={false}
        />
      </BarChart>
    );
  const printWidth = Math.max(
    180,
    Math.round((900 * WIDGET_COLUMNS[w.size]) / 12 - 20)
  );
  return (
    <div className="p-3">
      <div
        role="img"
        aria-label={`${widgetTitle(w)} chart`}
        style={{ height: 230, width: print ? printWidth : "100%" }}
      >
        <ResponsiveContainer width={print ? printWidth : "100%"} height={230}>
          {chart}
        </ResponsiveContainer>
      </div>
      {data.kind === "series" && (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--ks-rule)] pt-2 text-xs">
          {data.series.map((r, i) => (
            <div key={`${r.label}-${i}`}>
              <dt className="inline text-[var(--ks-muted)]">{r.label}: </dt>
              <dd className="num inline font-medium">
                {formatWidgetValue(r.value, data.unit)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
