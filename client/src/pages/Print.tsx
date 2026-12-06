import { EmptyState, Loading } from "@/components/ks/Layout";
import {
  lazy,
  Suspense,
  type ComponentType,
  type LazyExoticComponent,
} from "react";

/**
 * /print/:kind/:id — printable documents rendered outside the app shell.
 * Each layout uses components/print/PrintDocument. Add `?autoprint=1` to open
 * the browser print dialog once the document has loaded.
 *
 *   daily/:reportId              daily field report
 *   log/:itemId                  workflow log item (RFI, CO, delay notice, delivery issue…)
 *   lookahead/:projectId | all   3-week look-ahead (query: from, foreman)
 *   dashboard/:dashboardId       dashboard
 *   report/:reportId             saved report (query: run-time params)
 *   fieldbrief/:projectId        field-coordination brief (query: days)
 */
const KINDS: Record<
  string,
  LazyExoticComponent<ComponentType<{ id: string }>>
> = {
  daily: lazy(() => import("@/features/print/DailyReportPrint")),
  log: lazy(() => import("@/features/print/LogPrint")),
  lookahead: lazy(() => import("@/features/print/LookaheadPrint")),
  dashboard: lazy(() => import("@/features/print/DashboardPrint")),
  report: lazy(() => import("@/features/print/ReportPrint")),
  lift: lazy(() => import("@/features/print/LiftPrint")),
  fieldbrief: lazy(() => import("@/features/print/FieldBriefPrint")),
};

export default function Print({
  params,
}: {
  params: { kind: string; id: string };
}) {
  const Doc = KINDS[params.kind];
  if (!Doc)
    return (
      <EmptyState
        className="m-6"
        title="Unknown document"
        body="This print link is not valid."
      />
    );
  return (
    <Suspense
      fallback={<Loading label="Preparing document…" className="h-dvh" />}
    >
      <Doc id={params.id} />
    </Suspense>
  );
}
