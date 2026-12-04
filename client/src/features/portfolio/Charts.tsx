import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  BarChart,
  Bar,
} from "recharts";
import { useLocation } from "wouter";
import type { RouterOutputs } from "@/lib/ref";
import { EmptyState } from "@/components/ks/Layout";
import { fmtDate, fmtNum } from "@/lib/format";
import { useThemeTokens } from "@/hooks/useThemeTokens";

const CHART_TOKENS = [
  "--ks-rule-soft",
  "--ks-muted",
  "--ks-accent-ink",
  "--chart-2",
] as const;

type Portfolio = RouterOutputs["dashboard"]["portfolio"];
const tooltipStyle = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--ks-rule)",
  borderRadius: 8,
  boxShadow: "0 4px 12px rgba(16,24,40,0.08)",
  fontSize: 12,
};
export function TonsChart({ data }: { data: Portfolio["tons"] }) {
  const colors = useThemeTokens(CHART_TOKENS);
  if (!data.length)
    return (
      <EmptyState
        title="No tonnage plan"
        body="Plan erection sequences and approve daily progress to build the curve."
        className="py-10"
      />
    );
  return (
    <div
      className="h-72 p-3"
      role="img"
      aria-label="Cumulative tons erected versus plan by week"
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data}
          margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
        >
          <CartesianGrid stroke={colors["--ks-rule-soft"]} vertical={false} />
          <XAxis
            dataKey="week"
            tickFormatter={v => fmtDate(v)}
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
            minTickGap={30}
          />
          <YAxis
            width={55}
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
          />
          <Tooltip
            labelFormatter={v => `Week of ${fmtDate(String(v))}`}
            formatter={(v: number) => `${fmtNum(v, 1)} t`}
            contentStyle={tooltipStyle}
            labelStyle={{ color: "var(--ks-ink)" }}
            itemStyle={{ color: "var(--ks-ink-2)" }}
            cursor={{ fill: "var(--ks-gray-soft)", stroke: "var(--ks-muted)" }}
          />
          <Legend
            wrapperStyle={{ fontSize: 11 }}
            formatter={value => (
              <span className="text-[var(--ks-ink-2)]">{value}</span>
            )}
          />
          <Line
            dataKey="planned"
            name="Planned"
            stroke={colors["--ks-muted"]}
            strokeDasharray="4 3"
            dot={false}
            strokeWidth={1.5}
            isAnimationActive={false}
          />
          <Line
            dataKey="erected"
            name="Erected"
            stroke={colors["--ks-accent-ink"]}
            strokeWidth={2.5}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
export function RfiChart({ data }: { data: Portfolio["rfiAging"] }) {
  const colors = useThemeTokens(CHART_TOKENS);
  const [, navigate] = useLocation();
  // Empty axes read as a broken chart. Say there is nothing open.
  if (!data.some(d => d.count > 0))
    return (
      <EmptyState
        title="No open RFIs"
        body="Open RFIs show here by how long they have been waiting."
        className="py-10"
      />
    );
  return (
    <div className="h-56 p-3" role="img" aria-label="Open RFIs by age">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: -20, right: 8, top: 10 }}>
          <CartesianGrid stroke={colors["--ks-rule-soft"]} vertical={false} />
          <XAxis
            dataKey="bucket"
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            labelStyle={{ color: "var(--ks-ink)" }}
            itemStyle={{ color: "var(--ks-ink-2)" }}
            cursor={{ fill: "var(--ks-gray-soft)", stroke: "var(--ks-muted)" }}
          />
          <Bar
            dataKey="count"
            name="Open RFIs"
            fill={colors["--chart-2"]}
            maxBarSize={48}
            isAnimationActive={false}
            cursor="pointer"
            onClick={() => navigate("/logs/rfi")}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
export function CrewChart({ data }: { data: Portfolio["crewHours"]["byJob"] }) {
  const colors = useThemeTokens(CHART_TOKENS);
  const [, navigate] = useLocation();
  if (!data.length)
    return (
      <EmptyState
        title="No crew hours this week"
        body="Submit timesheets or approve daily reports to post hours."
        className="py-8"
      />
    );
  return (
    <div
      className="h-56 p-3"
      role="img"
      aria-label="Crew hours this week by job"
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data.map(j => ({ ...j, label: j.code || j.name }))}
          layout="vertical"
          margin={{ top: 8, bottom: 0, right: 15 }}
        >
          <CartesianGrid stroke={colors["--ks-rule-soft"]} horizontal={false} />
          <XAxis
            type="number"
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={78}
            tick={{ fontSize: 11, fill: colors["--ks-muted"] }}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            labelStyle={{ color: "var(--ks-ink)" }}
            itemStyle={{ color: "var(--ks-ink-2)" }}
            cursor={{ fill: "var(--ks-gray-soft)", stroke: "var(--ks-muted)" }}
            formatter={(v: number) => `${fmtNum(v, 1)} h`}
          />
          <Bar
            dataKey="hours"
            name="Crew hours"
            fill={colors["--chart-2"]}
            maxBarSize={24}
            isAnimationActive={false}
            cursor="pointer"
            onClick={d => {
              if (d.projectId) navigate(`/jobs/${d.projectId}`);
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
