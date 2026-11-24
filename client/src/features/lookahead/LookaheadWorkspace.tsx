import { PRINT_TAB } from "@/lib/links";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Printer, RefreshCw } from "lucide-react";
import {
  PageHeader,
  Panel,
  EmptyState,
  ErrorState,
  Field,
  Loading,
} from "@/components/ks/Layout";
import { SimpleSelect } from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { fmtDate, fmtNum } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { shiftLookaheadDay } from "@shared/lookahead";
import { HoldsList, LookaheadGrid, LookaheadLegend } from "./LookaheadGrid";
export default function LookaheadWorkspace({
  projectId,
}: {
  projectId?: number;
}) {
  const { prefs } = usePrefs();
  const [from, setFrom] = useState<string>();
  const [selectedJobs, setSelectedJobs] = useState<number[] | undefined>();
  const [foreman, setForeman] = useState<number>();
  const q = trpc.lookahead.get.useQuery(
    {
      projectIds: projectId ? [projectId] : selectedJobs,
      from,
      weekStart: prefs.formats.weekStart,
      foreman,
    },
    { staleTime: 30_000 }
  );
  const data = q.data;
  const printParams = new URLSearchParams();
  if (data) printParams.set("from", data.window.from);
  if (foreman) printParams.set("foreman", String(foreman));
  if (!projectId && selectedJobs)
    printParams.set("jobs", selectedJobs.join(","));
  const printUrl = `/print/lookahead/${projectId ?? "all"}?${printParams}`;
  return (
    <>
      <PageHeader
        eyebrow="Field planning"
        title="3-week look-ahead"
        subtitle="Align erection work, crew, deliveries and release holds before the field huddle."
        actions={
          <Button asChild variant="outline" disabled={!data}>
            <a
              href={printUrl}
              target={PRINT_TAB}
              aria-disabled={!data}
            >
              <Printer className="size-4" /> Print / PDF
            </a>
          </Button>
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        <Panel title="Planning window" bodyClassName="space-y-3 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              aria-label="Previous week"
              disabled={!data}
              onClick={() =>
                data && setFrom(shiftLookaheadDay(data.window.from, -7))
              }
            >
              <ChevronLeft className="size-4" /> Previous week
            </Button>
            <Button variant="outline" onClick={() => setFrom(undefined)}>
              This week
            </Button>
            <Button
              variant="outline"
              aria-label="Next week"
              disabled={!data}
              onClick={() =>
                data && setFrom(shiftLookaheadDay(data.window.from, 7))
              }
            >
              Next week <ChevronRight className="size-4" />
            </Button>
            {data && (
              <span className="num text-sm font-medium sm:ml-2">
                {fmtDate(data.window.from)} — {fmtDate(data.window.to)}
              </span>
            )}
            <Button
              variant="ghost"
              className="ml-auto"
              aria-label="Refresh look-ahead"
              onClick={() => void q.refetch()}
              disabled={q.isFetching}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {!projectId && (
              <Field label="Jobs (multiple)">
                <details className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)]">
                  <summary className="min-h-12 cursor-pointer p-3 text-sm">
                    {selectedJobs === undefined
                      ? "All visible jobs"
                      : `${fmtNum(selectedJobs.length)} jobs selected`}
                  </summary>
                  <div className="max-h-64 overflow-y-auto border-t border-[var(--ks-rule)] p-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedJobs(undefined)}
                    >
                      All visible jobs
                    </Button>
                    {data?.availableJobs.map(p => (
                      <label
                        key={p.id}
                        className="flex min-h-12 cursor-pointer items-center gap-3 px-2"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--ks-accent-ink)]"
                          checked={
                            selectedJobs === undefined ||
                            selectedJobs.includes(p.id)
                          }
                          onChange={e =>
                            setSelectedJobs(prev => {
                              const ids =
                                prev ?? data.availableJobs.map(j => j.id);
                              return e.target.checked
                                ? [...new Set([...ids, p.id])]
                                : ids.filter(id => id !== p.id);
                            })
                          }
                        />
                        {p.code ? `${p.code} · ` : ""}
                        {p.name}
                      </label>
                    ))}
                  </div>
                </details>
              </Field>
            )}
            <Field label="Foreman / crew lead">
              <SimpleSelect
                value={foreman ? String(foreman) : "all"}
                onChange={v =>
                  setForeman(v && v !== "all" ? Number(v) : undefined)
                }
                options={[
                  { value: "all", label: "All crew / foremen" },
                  ...(data?.people ?? []).map(p => ({
                    value: String(p.id),
                    label: p.name,
                  })),
                ]}
              />
            </Field>
          </div>
          <LookaheadLegend />
          <details className="text-xs text-[var(--ks-muted)]">
            <summary className="cursor-pointer py-2">
              How crew and hold filters work
            </summary>
            <p className="mt-1 max-w-4xl">
              {data?.filterExplanation ??
                "Crew filters use task assignments and daily-report foremen in the planning window."}
            </p>
            <p className="mt-1">
              Only jobs you can view are included. RFI details also require
              log-view permission. No financial data is included.
            </p>
          </details>
        </Panel>
        {q.isLoading ? (
          <Loading label="Loading the field plan…" />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !data?.jobs.length ? (
          <EmptyState
            title="No matching jobs"
            body="Choose another crew / job filter, or return to this week."
          />
        ) : (
          data.jobs.map(job => (
            <Panel
              key={job.id}
              title={`${job.code ? `${job.code} · ` : ""}${job.name}`}
              actions={
                <span className="num text-xs">
                  {fmtNum(job.rows.length)} active items
                </span>
              }
              bodyClassName="pb-3"
            >
              <LookaheadGrid job={job} />
              <div className="mt-4 border-t border-[var(--ks-rule)] p-3">
                <h3 className="mb-2 text-sm font-semibold">Holds to resolve</h3>
                <HoldsList job={job} />
              </div>
            </Panel>
          ))
        )}
      </div>
    </>
  );
}
