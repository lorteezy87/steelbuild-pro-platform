import { PrintDocument } from "@/components/print/PrintDocument";
import { ErrorState, Loading } from "@/components/ks/Layout";
import {
  WidgetContent,
  WIDGET_COLUMNS,
  widgetTitle,
} from "@/features/dashboards/WidgetContent";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { fmtDate } from "@/lib/format";
import {
  dashboardFiltersSchema,
  RANGE_PRESETS,
  type DashboardFiltersInput,
} from "@shared/dashboardWidgets";

export default function DashboardPrint({ id }: { id: string }) {
  const dashboardId = Number(id);
  const { ref } = useRefData();
  let filters: DashboardFiltersInput | undefined;
  let filterError: Error | null = null;
  const raw = new URLSearchParams(window.location.search).get("filters");
  if (raw) {
    try {
      filters = dashboardFiltersSchema.parse(JSON.parse(raw));
    } catch {
      filterError = new Error(
        "Invalid print filters. Open Print / PDF from the dashboard again."
      );
    }
  }
  const q = trpc.boards.get.useQuery(
    { id: dashboardId || 1, filters },
    {
      enabled: !filterError && Number.isFinite(dashboardId) && dashboardId > 0,
      refetchOnWindowFocus: false,
    }
  );
  const b = q.data;
  const workspace = b?.appliedFilters.workspaceId
    ? (ref?.workspaces.find(w => w.id === b.appliedFilters.workspaceId)?.name ??
      "Selected workspace")
    : "All visible workspaces";
  const jobNames =
    b?.jobs.map(j => j.code || j.name).join(", ") || "No visible jobs";
  const dates = b
    ? b.params.from || b.params.to
      ? `${fmtDate(b.params.from)} – ${fmtDate(b.params.to)}`
      : RANGE_PRESETS[b.appliedFilters.range?.preset ?? "all"]
    : "Loading…";
  return (
    <PrintDocument
      title={b?.name ?? "Dashboard"}
      docNumber={`Dashboard ${id}`}
      subtitle={b?.description ?? undefined}
      orientation="landscape"
      ready={!!b && !q.isFetching && !filterError}
      meta={
        b
          ? [
              { label: "Workspace", value: workspace },
              { label: "Dates", value: dates },
              { label: "Jobs (viewer permitted)", value: jobNames, wide: true },
            ]
          : []
      }
    >
      <style>{`.dashboard-print-grid { display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); gap:12px; } .dashboard-print-widget { min-width:0; overflow:hidden; border:1px solid #aaa; break-inside:avoid; } .dashboard-print-widget h2 { font-size:12px; font-weight:600; padding:8px; border-bottom:1px solid #ccc; } .dashboard-report-print { width:100%; } .dashboard-report-print .overflow-auto { max-height:none !important; overflow:visible !important; } .dashboard-report-print button { display:none; } @media print { .dashboard-print-widget { background:white; } }`}</style>
      {filterError ? (
        <ErrorState error={filterError} />
      ) : !Number.isFinite(dashboardId) || dashboardId <= 0 ? (
        <ErrorState error={new Error("Invalid dashboard ID")} />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : !b ? (
        <Loading />
      ) : (
        <div className="dashboard-print-grid">
          {b.widgets.map((w, i) => (
            <section
              key={w.id ?? i}
              className="dashboard-print-widget ks-print-avoid-break"
              style={{ gridColumn: `span ${WIDGET_COLUMNS[w.size]}` }}
            >
              <h2>{widgetTitle(w)}</h2>
              <WidgetContent widget={w} print />
            </section>
          ))}
        </div>
      )}
      {b && !b.widgets.length && <p>No widgets on this dashboard.</p>}
    </PrintDocument>
  );
}
