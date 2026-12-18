import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { ErrorState, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { AgentItemList } from "./AgentItemRow";

/** Agent proposals waiting on this person: the same cards as the Agents screen, in the Approvals queue. */
export function AgentProposalQueue() {
  const q = trpc.agents.home.useQuery(undefined, { refetchInterval: 120_000 });
  if (q.isLoading) return <Loading label="Loading agent proposals" />;
  if (q.error) return <ErrorState error={q.error} />;
  const d = q.data;
  if (!d) return null;
  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)]">
        <AgentItemList
          items={d.needsYou}
          today={d.today}
          snoozeChoices={d.snoozeChoices}
          empty={{
            title: "No agent proposals need your decision",
            body: "When an agent has an action to propose on one of your jobs, it waits here with a need-by date and why.",
          }}
        />
      </div>
      <p className="mt-3 text-[13px] text-muted-foreground">
        {d.snoozed.length > 0 && `${d.snoozed.length} snoozed. `}
        {d.risks.length > 0 &&
          `${d.risks.length} ${d.risks.length === 1 ? "risk is" : "risks are"} being watched. `}
        <Button variant="link" size="sm" className="h-auto p-0" asChild>
          <Link href="/agents">Open project agents</Link>
        </Button>
      </p>
    </div>
  );
}
