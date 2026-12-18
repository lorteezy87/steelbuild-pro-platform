import { useState } from "react";
import { Link } from "wouter";
import { BellOff } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import type { RouterOutputs } from "@/lib/ref";
import { errMsg, fmtDate } from "@/lib/format";
import { DateInput, SimpleSelect } from "@/components/ks/Controls";
import {
  ErrorState,
  Field,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Pill, type Tone } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { AgentItemList, useAgentRefresh } from "@/features/agents/AgentItemRow";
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
 * what is snoozed. Agents or single rules that do not fit this job can be muted here, and every mute is listed so
 * silence is never mistaken for a clean job.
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
            {d.mutes.length > 0 && (
              <p className="flex items-start gap-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-3 py-2 text-sm text-[var(--ks-ink)]">
                <BellOff className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {d.mutes.length === 1
                    ? "1 check is muted on this job"
                    : `${d.mutes.length} checks are muted on this job`}
                  . Muted checks raise nothing here and are left out of the
                  job's health.
                </span>
              </p>
            )}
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
            {(d.mutes.length > 0 || d.canMute) && (
              <MutePanel projectId={projectId} data={d} />
            )}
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

type JobRisks = RouterOutputs["agents"]["forJob"];
const ALL = "__all__";

/** What is muted on this job, and the control to mute an agent or one of its rules. */
function MutePanel({ projectId, data }: { projectId: number; data: JobRisks }) {
  const refresh = useAgentRefresh();
  const [agent, setAgent] = useState<string | null>(null);
  const [rule, setRule] = useState<string>(ALL);
  const [until, setUntil] = useState<string | null>(null);
  const rules = data.muteChoices.find(a => a.agent === agent)?.rules ?? [];
  const mute = trpc.agents.muteJob.useMutation({
    onSuccess: () => {
      refresh();
      setAgent(null);
      setRule(ALL);
      setUntil(null);
      toast.success(
        "Muted on this job. Its open cards clear on the next check."
      );
    },
    onError: e => toast.error(errMsg(e)),
  });
  const unmute = trpc.agents.unmuteJob.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Unmuted. It is checked again on the next run.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const pastDay = until != null && until < data.today;
  return (
    <Panel
      title={`Muted on this job (${data.mutes.length})`}
      bodyClassName="p-0"
    >
      {data.mutes.length > 0 && (
        <ul className="divide-y divide-[var(--ks-rule-soft)]">
          {data.mutes.map(m => (
            <li
              key={m.id}
              className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
            >
              <span className="min-w-0 text-[var(--ks-ink)]">
                <span className="font-medium">{m.agentName}</span>
                {": "}
                {m.ruleLabel ?? "every check"}
                <span className="text-muted-foreground">
                  {m.until
                    ? ` · through ${fmtDate(m.until)}`
                    : " · until someone unmutes it"}
                </span>
              </span>
              {data.canMute && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={unmute.isPending}
                  onClick={() => unmute.mutate({ id: m.id })}
                >
                  Unmute
                  <span className="sr-only">
                    {" "}
                    {m.agentName} {m.ruleLabel ?? "every check"}
                  </span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.canMute && (
        <div className="grid gap-3 border-t border-[var(--ks-rule)] bg-[var(--ks-bone)] px-4 py-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
          <Field label="Mute this agent">
            <SimpleSelect
              value={agent}
              onChange={v => {
                setAgent(v);
                setRule(ALL);
              }}
              options={data.muteChoices.map(a => ({
                value: a.agent as string,
                label: a.name,
              }))}
              placeholder="Pick an agent"
            />
          </Field>
          <Field label="Which check">
            <SimpleSelect
              value={rule}
              onChange={v => setRule(v ?? ALL)}
              disabled={!agent}
              options={[
                { value: ALL, label: "Every check" },
                ...rules.map(r => ({ value: r.rule, label: r.label })),
              ]}
            />
          </Field>
          <Field label="Through (optional)">
            <DateInput value={until} onChange={setUntil} />
          </Field>
          <Button
            disabled={!agent || pastDay || mute.isPending}
            onClick={() =>
              agent &&
              mute.mutate({
                projectId,
                agent: agent as JobRisks["muteChoices"][number]["agent"],
                rule: rule === ALL ? null : rule,
                until,
              })
            }
          >
            Mute on this job
          </Button>
          {pastDay && (
            <p className="text-[13px] text-destructive sm:col-span-4">
              Pick today or a later day, or leave it empty to mute until someone
              unmutes it.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}
