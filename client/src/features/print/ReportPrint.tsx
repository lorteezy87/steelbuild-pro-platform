import { PrintDocument, PrintSection } from "@/components/print/PrintDocument";
import { Loading, ErrorState } from "@/components/ks/Layout";
import { trpc } from "@/lib/trpc";
import { fmtNum } from "@/lib/format";
import { ReportResult } from "@/features/reports/ReportResult";
import { formatCell, normalizeConfig } from "@/features/reports/model";
import { exportTable } from "@/features/reports/exportSheet";
import {
  paramsFromSearch,
  parameterSummary,
} from "@/features/reports/RunParameters";

export default function ReportPrint({ id }: { id: string }) {
  const reportId = Number(id);
  const params = paramsFromSearch();
  const q = trpc.reports.runSaved.useQuery(
    { id: reportId || 1, params },
    { enabled: Number.isInteger(reportId) && reportId > 0, retry: false }
  );
  const jobs = trpc.projects.list.useQuery();
  if (!Number.isInteger(reportId) || reportId < 1)
    return <ErrorState error={new Error("Invalid report ID")} />;
  const report = q.data?.report,
    result = q.data?.result;
  const table = result ? exportTable(result) : null;
  const config = report ? normalizeConfig(report.config) : undefined;
  const filterSummary =
    config?.filters
      .map(
        f =>
          `${result?.columns.find(c => c.key === f.field)?.label ?? f.field} ${f.op} ${Array.isArray(f.value) ? f.value.join(" – ") : String(f.value ?? "")}`
      )
      .join("; ") || "None";
  return (
    <PrintDocument
      title={report?.name ?? "Report"}
      docNumber={`REPORT-${id}`}
      subtitle={report?.description}
      ready={!!result && !q.isFetching && !q.error && !jobs.isLoading}
      orientation={(table?.columns.length ?? 0) > 6 ? "landscape" : "portrait"}
      meta={[
        {
          label: "Parameters",
          value: parameterSummary(params, jobs.data),
          wide: true,
        },
        { label: "Filters", value: filterSummary, wide: true },
        {
          label: "Matching records",
          value: result ? fmtNum(result.totalRows) : "Loading",
        },
        { label: "Output", value: config?.output },
        {
          label: "Data",
          value: result?.truncated
            ? "Capped / partial result"
            : "Complete result",
          wide: true,
        },
      ]}
    >
      {q.error ? (
        <ErrorState error={q.error} />
      ) : q.isLoading ? (
        <Loading />
      ) : (
        result &&
        table && (
          <>
            {!["table", "pivot"].includes(result.output) && (
              <PrintSection title="Report visualization">
                <div className="ks-print-avoid-break">
                  <ReportResult result={result} config={config} />
                </div>
              </PrintSection>
            )}
            <PrintSection
              title={
                result.output === "table" || result.output === "pivot"
                  ? "Report"
                  : "Report data"
              }
            >
              <table className="ks-print-table">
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
                  {table.rows.map((r, i) => (
                    <tr key={i} className={r._rowType ? "font-bold" : ""}>
                      {table.columns.map(c => (
                        <td
                          key={c.key}
                          className={
                            ["number", "currency", "percent"].includes(c.type)
                              ? "text-right num"
                              : ""
                          }
                        >
                          {formatCell(r[c.key], c)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </PrintSection>
            {result.truncated && (
              <p className="ks-print-muted">
                This result is capped. Narrow the job/date filters for a
                complete report.
              </p>
            )}
          </>
        )
      )}
    </PrintDocument>
  );
}
