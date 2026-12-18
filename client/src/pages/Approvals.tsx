import { PageHeader, TabStrip } from "@/components/ks/Layout";
import {
  DailyApprovalQueue,
  ExpenseApprovalQueue,
  TimeApprovalQueue,
} from "@/features/time/ApprovalQueues";
import { AgentProposalQueue } from "@/features/agents/AgentProposalQueue";
import { trpc } from "@/lib/trpc";
import { useLocation, useSearch } from "wouter";

export default function Approvals() {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const requested = new URLSearchParams(search).get("tab");
  const badges = trpc.ref.badges.useQuery();
  const active =
    requested === "time"
      ? "time"
      : requested === "expenses"
        ? "expenses"
        : ["daily", "daily-reports", "dailyReports"].includes(requested ?? "")
          ? "daily"
          : "agents";
  function select(key: string) {
    const params = new URLSearchParams(search);
    params.set("tab", key);
    navigate(`${location}?${params.toString()}`, { replace: true });
  }
  return (
    <>
      <PageHeader
        eyebrow="Review / post / invoice"
        title="Approvals"
        subtitle="Decide agent proposals, and review crew hours, job expenses and daily field reports."
      />
      <div className="px-6 pt-2">
        <TabStrip
          active={active}
          onSelect={select}
          tabs={[
            {
              key: "agents",
              label: "Agent proposals",
              badge: badges.data?.agents,
            },
            { key: "time", label: "Time", badge: badges.data?.time },
            {
              key: "expenses",
              label: "Expenses",
              badge: badges.data?.expenses,
            },
            { key: "daily", label: "Daily reports", badge: badges.data?.daily },
          ]}
        />
      </div>
      <div className="p-6">
        {active === "agents" ? (
          <AgentProposalQueue />
        ) : active === "time" ? (
          <TimeApprovalQueue />
        ) : active === "expenses" ? (
          <ExpenseApprovalQueue />
        ) : (
          <DailyApprovalQueue />
        )}
      </div>
    </>
  );
}
