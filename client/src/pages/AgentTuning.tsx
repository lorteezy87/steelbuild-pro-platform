import { useState } from "react";
import { Link, useSearch, useLocation } from "wouter";
import { ArrowLeft, History } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { fmtDate } from "@/lib/format";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { toolInputClass } from "@/features/tools/toolState";
import { AGENTS, fmtMoney } from "@shared/agents";

const RANGES = [30, 90, 365] as const;

/**
 * Agent tuning (Pattern 9 — Analytics / Reporting, report runner). Two reports with their parameters beside them:
 * how each rule has fared in the decision log over a range, and a replay of one job's history through the agents.
 * Administrators only; nothing here changes data.
 */
export default function AgentTuning() {
  const { isAdmin } = useRefData();
  const search = useSearch();
  const [location, navigate] = useLocation();
  const params = new URLSearchParams(search);
  const job = params.get("job") ?? "";
  const days = Number(params.get("days")) || 90;
  const set = (key: string, value: string | null) => {
    const p = new URLSearchParams(search);
    if (value) p.set(key, value);
    else p.delete(key);
    navigate(`${location}?${p.toString()}`, { replace: true });
  };
  const [picked, setPicked] = useState(job);

  const rules = trpc.agents.rules.useQuery({ days }, { enabled: isAdmin });
  const jobs = trpc.agents.replayJobs.useQuery(undefined, {
    enabled: isAdmin,
  });
  const replay = trpc.agents.replay.useQuery(
    { projectId: Number(job) },
    { enabled: isAdmin && !!job, staleTime: Infinity, retry: false }
  );

  if (!isAdmin)
    return (
      <div>
        <PageHeader eyebrow="Operations / agents" title="Agent tuning" />
        <EmptyState
          className="py-16"
          title="Administrators only"
          body="Ask an administrator to look at how the agents are tuned."
        />
      </div>
    );

  const r = replay.data;
  return (
    <div>
      <PageHeader
        eyebrow="Operations / agents"
        title="Agent tuning"
        subtitle="How people answer each rule, and what the agents would have caught on a past job. Read-only."
        actions={
          <Button variant="outline" asChild>
            <Link href="/agents">
              <ArrowLeft className="size-4" aria-hidden />
              Back to agents
            </Link>
          </Button>
        }
      />
      <div className="p-4 sm:p-6">
        <div className="mx-auto w-full max-w-6xl space-y-6">
          <Panel title="Replay a job" bodyClassName="p-4 sm:p-5 space-y-4">
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={e => {
                e.preventDefault();
                set("job", picked || null);
              }}
            >
              <label className="block min-w-0 flex-1 text-sm">
                Job
                <select
                  className={`${toolInputClass} mt-1`}
                  value={picked}
                  disabled={jobs.isLoading}
                  onChange={e => setPicked(e.target.value)}
                >
                  <option value="">
                    {jobs.isLoading ? "Loading jobs…" : "Select a job"}
                  </option>
                  {(jobs.data ?? []).map(j => (
                    <option key={j.id} value={j.id}>
                      {j.code ? `${j.code} · ` : ""}
                      {j.name} (
                      {j.state === "active"
                        ? `${Math.round(j.percentComplete ?? 0)}%`
                        : j.state.replace("_", " ")}
                      )
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" disabled={!picked || replay.isFetching}>
                <History className="size-4" aria-hidden />
                Run the replay
              </Button>
            </form>
            <p className="text-[13px] text-muted-foreground">
              Steps through the job one working day at a time, rebuilding each
              day from the dates on its records, and runs the agents' rules as
              if it were that day. Closed jobs and the ones furthest along are
              listed first.
            </p>
            {!job ? null : replay.isLoading ? (
              <Loading label="Replaying the job" />
            ) : replay.error ? (
              <ErrorState error={replay.error} />
            ) : r ? (
              <ReplayResult r={r} />
            ) : null}
          </Panel>

          <Panel
            title="How each rule has fared"
            actions={
              <label className="flex items-center gap-2 text-[13px]">
                <span className="text-muted-foreground">Range</span>
                <select
                  className="h-9 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-sm"
                  value={days}
                  onChange={e => set("days", e.target.value)}
                >
                  {RANGES.map(n => (
                    <option key={n} value={n}>
                      Last {n} days
                    </option>
                  ))}
                </select>
              </label>
            }
          >
            {rules.isLoading ? (
              <Loading label="Loading the decision log" />
            ) : rules.error ? (
              <ErrorState error={rules.error} />
            ) : !rules.data?.length ? (
              <EmptyState
                className="py-10"
                title="Nothing in the decision log yet"
                body="Every flag raised, approved, dismissed, ignored or cleared is logged here once the agents have run."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="ks-table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th className="text-right">Raised</th>
                      <th className="text-right">Approved</th>
                      <th className="text-right">Dismissed</th>
                      <th className="text-right">Ignored</th>
                      <th className="text-right">Cleared</th>
                      <th className="text-right">Acted on</th>
                      <th className="text-right">Hours to decide</th>
                      <th>What it says</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.data.map(s => (
                      <tr key={`${s.agent}:${s.rule}`}>
                        <td>
                          <span className="font-medium">{s.agentName}</span>
                          <span className="text-muted-foreground">
                            {" "}
                            {s.rule.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="num text-right">{s.raised}</td>
                        <td className="num text-right">{s.approved}</td>
                        <td className="num text-right">{s.dismissed}</td>
                        <td className="num text-right">{s.ignored}</td>
                        <td className="num text-right">{s.resolved}</td>
                        <td className="num text-right">
                          {s.actedRate == null
                            ? "–"
                            : `${Math.round(s.actedRate * 100)}%`}
                        </td>
                        <td className="num text-right">
                          {s.medianHoursToDecide ?? "–"}
                        </td>
                        <td className="min-w-[220px] text-[13px] text-muted-foreground">
                          {s.hint ?? "Not enough decisions yet"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

type Replay = RouterOutputs["agents"]["replay"];

function ReplayResult({ r }: { r: Replay }) {
  const b = r.backtest;
  return (
    <div className="space-y-5">
      <p className="text-sm text-[var(--ks-ink)]">
        {r.job.code ? `${r.job.code} ` : ""}
        {r.job.name}: {fmtDate(r.from)} to {fmtDate(r.to)}, {r.workdays} working
        days, {r.episodes.length} flags.
      </p>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Kpi
          label="Sequences started late"
          value={b.lateStarts}
          tone={b.lateStarts ? "amber" : "green"}
        />
        <Kpi
          label="Flagged before the start"
          value={`${b.caught} of ${b.lateStarts}`}
          sub={
            b.medianLeadDays != null
              ? `Median ${b.medianLeadDays} working days of warning`
              : undefined
          }
          tone={b.missed ? "amber" : "green"}
        />
        <Kpi
          label="Missed"
          value={b.missed}
          sub="Late with nothing upstream to see"
          tone={b.missed ? "red" : "green"}
        />
        <Kpi
          label="False alarms"
          value={b.falseAlarms}
          sub="Flagged, then started on time"
          tone={b.falseAlarms ? "amber" : "green"}
        />
      </div>

      <section aria-label="Sequences">
        <h3 className="ks-section-title mb-2">Sequences</h3>
        <div className="overflow-x-auto rounded-md border border-[var(--ks-rule)]">
          <table className="ks-table">
            <thead>
              <tr>
                <th>Sequence</th>
                <th>Planned start</th>
                <th>Actual start</th>
                <th className="text-right">Days late</th>
                <th>First flagged</th>
                <th className="text-right">Warning (working days)</th>
              </tr>
            </thead>
            <tbody>
              {r.sequences.map(s => (
                <tr key={s.taskId}>
                  <td className="font-medium">{s.name}</td>
                  <td className="num">{fmtDate(s.plannedStart)}</td>
                  <td className="num">
                    {s.actualStart ? fmtDate(s.actualStart) : "Not started"}
                  </td>
                  <td className="num text-right">
                    {s.daysLate == null ? "–" : Math.max(0, s.daysLate)}
                  </td>
                  <td className="num">
                    {s.flaggedFrom ? fmtDate(s.flaggedFrom) : "Not flagged"}
                  </td>
                  <td className="num text-right">{s.leadDays ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Rules replayed">
        <h3 className="ks-section-title mb-2">Rules replayed</h3>
        <div className="overflow-x-auto rounded-md border border-[var(--ks-rule)]">
          <table className="ks-table">
            <thead>
              <tr>
                <th>Rule</th>
                <th className="text-right">Flags</th>
                <th className="text-right">Median days flagged</th>
                <th className="text-right">Median warning</th>
              </tr>
            </thead>
            <tbody>
              {r.rules.map(x => (
                <tr key={`${x.agent}:${x.rule}`}>
                  <td>
                    <span className="font-medium">{x.label}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {x.agentName}
                    </span>
                  </td>
                  <td className="num text-right">{x.episodes}</td>
                  <td className="num text-right">
                    {x.medianDaysFlagged ?? "–"}
                  </td>
                  <td className="num text-right">{x.medianLeadDays ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Every flag">
        <h3 className="ks-section-title mb-2">
          Every flag, in the order it was raised
        </h3>
        {r.episodes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            The agents would not have flagged anything on this job.
          </p>
        ) : (
          <div className="max-h-[560px] overflow-auto rounded-md border border-[var(--ks-rule)]">
            <table className="ks-table">
              <thead>
                <tr>
                  <th>First flagged</th>
                  <th>Agent</th>
                  <th>Flag</th>
                  <th>Owner</th>
                  <th className="text-right">Score</th>
                  <th className="text-right">At risk</th>
                  <th>What happened</th>
                </tr>
              </thead>
              <tbody>
                {r.episodes.map((e, i) => (
                  <tr key={`${e.agent}:${e.rule}:${e.subject}:${i}`}>
                    <td className="num whitespace-nowrap">
                      {fmtDate(e.firstDay)}
                      {e.lastDay !== e.firstDay
                        ? ` to ${fmtDate(e.lastDay)}`
                        : ""}
                    </td>
                    <td className="whitespace-nowrap">
                      {AGENTS[e.agent].name}
                    </td>
                    <td className="min-w-[240px]">{e.title}</td>
                    <td>{e.ownerName ?? "–"}</td>
                    <td className="num text-right">{e.score}</td>
                    <td className="num text-right">
                      {e.dollarsAtRisk != null
                        ? fmtMoney(e.dollarsAtRisk)
                        : "–"}
                    </td>
                    <td className="min-w-[200px] text-muted-foreground">
                      {e.outcome}
                      {e.leadDays != null
                        ? ` ${e.leadDays} working days of warning.`
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        aria-label="How the replay works"
        className="text-[13px] text-muted-foreground"
      >
        <h3 className="ks-section-title mb-1 text-[var(--ks-ink)]">
          How to read it
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          {r.notes.map(n => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
