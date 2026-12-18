import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { fmtDate } from "@/lib/format";
import { ErrorState, Loading, PageHeader, Panel } from "@/components/ks/Layout";
import { Pill, type Tone } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { AgentItemList } from "@/features/agents/AgentItemRow";
import type { JobHealth } from "@shared/agents";
import { useJob } from "./JobContext";

const HEALTH: Record<JobHealth, { label: string; tone: Tone }> = {
  at_risk: { label: "At risk", tone: "red" },
  watch: { label: "To watch", tone: "amber" },
  healthy: { label: "Healthy", tone: "green" },
};

/**
 * A job's risks (Pattern 10 — Inbox, inside a job): everything the project agents have open on this one job, with the
 * same cards and controls as the Agents screen. Proposals waiting on this person first, then what is watched, then
 * what is snoozed.
 */
export default function Risks() {
  const { projectId } = useJob();
  const q = trpc.agents.forJob.useQuery(
    { projectId },
    { refetchInterval: 120_000 }
  );
  const d = q.data;
  return (
    <div>
      <PageHeader
        title="Risks"
        subtitle={
          d
            ? `What the project agents have open on this job as of ${fmtDate(d.today)}.`
            : "What the project agents have open on this job."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {d && (
              <Pill tone={HEALTH[d.health].tone} dot>
                {HEALTH[d.health].label}
              </Pill>
            )}
            <Button variant="outline" asChild>
              <Link href="/agents">All jobs</Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        {q.isLoading ? (
          <Loading label="Loading risks" />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : d ? (
          <>
            <Panel
              title={`Needs you (${d.needsYou.length})`}
              bodyClassName="p-0"
            >
              <AgentItemList
                items={d.needsYou}
                today={d.today}
                snoozeChoices={d.snoozeChoices}
                empty={{
                  title: "Nothing needs your decision on this job",
                  body: "A proposal shows here with a need-by date and why when an agent has an action to offer.",
                }}
              />
            </Panel>
            <Panel title={`Watching (${d.risks.length})`} bodyClassName="p-0">
              <AgentItemList
                items={d.risks}
                today={d.today}
                snoozeChoices={d.snoozeChoices}
                empty={{
                  title: "No risks open on this job",
                  body: "Risks stay here until the condition behind them clears.",
                }}
              />
            </Panel>
            {d.snoozed.length > 0 && (
              <Panel
                title={`Snoozed (${d.snoozed.length})`}
                bodyClassName="p-0"
              >
                <AgentItemList
                  items={d.snoozed}
                  today={d.today}
                  snoozeChoices={d.snoozeChoices}
                  empty={{ title: "Nothing snoozed", body: "" }}
                />
              </Panel>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
