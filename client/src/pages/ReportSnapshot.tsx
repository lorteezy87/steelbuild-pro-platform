import { useState } from "react";
import { Link, useRoute } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { fmtDateTime, fmtNum, errMsg } from "@/lib/format";
import { PageHeader, Panel, Loading, ErrorState } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { ReportResult } from "@/features/reports/ReportResult";
import {
  exportCsv,
  exportXlsx,
  normalizeConfig,
} from "@/features/reports/model";
import { parameterSummary } from "@/features/reports/RunParameters";

export default function ReportSnapshot() {
  const [, params] = useRoute("/reports/snapshots/:id");
  const id = Number(params?.id);
  const [exporting, setExporting] = useState(false);
  const q = trpc.schedules.snapshot.useQuery(
    { id: id || 1 },
    { enabled: Number.isInteger(id) && id > 0, retry: false }
  );
  if (!Number.isInteger(id) || id < 1)
    return <ErrorState error={new Error("Invalid snapshot ID")} />;
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const snapshot = q.data;
  if (!snapshot) return null;
  return (
    <div>
      <PageHeader
        eyebrow="Reporting / stored snapshot"
        title={snapshot.reportName}
        subtitle={`Snapshot ${fmtDateTime(snapshot.createdAt)} · ${fmtNum(snapshot.rowCount)} matching records${snapshot.result.truncated ? " · Capped result" : ""}`}
        actions={
          <>
            <Link href="/reports">
              <Button size="sm" variant="outline">
                Report library
              </Button>
            </Link>
            <Button
              size="sm"
              variant="outline"
              onClick={() => exportCsv(snapshot.result, snapshot.reportName)}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={exporting}
              onClick={async () => {
                setExporting(true);
                try {
                  await exportXlsx(snapshot.result, snapshot.reportName);
                } catch (e) {
                  toast.error(errMsg(e));
                } finally {
                  setExporting(false);
                }
              }}
            >
              Excel
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">
          Stored with the recipient's permissions at run time. This is not a
          fresh live report. {parameterSummary(snapshot.params ?? undefined)}
        </p>
        <Panel>
          <ReportResult
            result={snapshot.result}
            config={normalizeConfig(snapshot.config)}
          />
        </Panel>
      </div>
    </div>
  );
}
