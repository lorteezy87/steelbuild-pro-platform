import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  DollarSign,
  FileQuestion,
  HardHat,
  Layers,
  Link2,
  RefreshCw,
  SlidersHorizontal,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { errMsg, fmtDate, fmtDateTime } from "@/lib/format";
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  TabStrip,
} from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  AGENTS,
  CHAIN_STAGES,
  fmtMoney,
  type AgentItemView,
  type AgentKey,
} from "@shared/agents";

const ICONS: Record<AgentKey, LucideIcon> = {
  schedule: CalendarClock,
  crew: HardHat,
  delivery: Truck,
  drawings: Layers,
  financial: DollarSign,
  logs: FileQuestion,
  chain: Link2,
};

type Tab = "needs" | "watching" | "done";

/**
 * Project agents (Pattern 10 — Inbox, standalone): what the agents propose, waiting for a decision, with what they
 * are watching and what was carried out on their own tabs. The agent strip filters the queue.
 */
export default function Agents() {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const tab = (
    ["needs", "watching", "done"].includes(params.get("tab") ?? "")
      ? params.get("tab")
      : "needs"
  ) as Tab;
  const agent = (params.get("agent") ?? null) as AgentKey | null;
  // A linked risk and the findings that are its links, from "Show links" on a row.
  const chain = params.get("chain");
  const set = (key: string, value: string | null) => {
    const p = new URLSearchParams(search);
    if (value) p.set(key, value);
    else p.delete(key);
    navigate(`${location}?${p.toString()}`, { replace: true });
  };
  const { isAdmin } = useRefData();
  const utils = trpc.useUtils();
  const q = trpc.agents.home.useQuery(undefined, { refetchInterval: 120_000 });
  const run = trpc.agents.runNow.useMutation({
    onSuccess: () => {
      utils.agents.home.invalidate();
      toast.success("Agents checked every job.");
    },
    onError: e => toast.error(errMsg(e)),
  });
  const d = q.data;
  const filter = (items: AgentItemView[]) =>
    items.filter(
      i => (!agent || i.agent === agent) && (!chain || i.chainKey === chain)
    );
  const shown = d
    ? filter(
        tab === "needs" ? d.needsYou : tab === "watching" ? d.risks : d.recent
      )
    : [];

  return (
    <div>
      <PageHeader
        eyebrow="Operations / agents"
        title="Project agents"
        subtitle={
          d
            ? `${fmtDate(d.today)} · last check ${d.lastRunAt ? fmtDateTime(new Date(d.lastRunAt)) : "not run yet"}`
            : "Checks on every active job. Nothing runs until you approve it."
        }
        actions={
          isAdmin ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <Link href="/agents/tuning">
                  <SlidersHorizontal className="size-4" aria-hidden />
                  Tune and replay
                </Link>
              </Button>
              <Button
                variant="outline"
                onClick={() => run.mutate()}
                disabled={run.isPending}
              >
                <RefreshCw
                  className={cn("size-4", run.isPending && "animate-spin")}
                  aria-hidden
                />
                Check now
              </Button>
            </div>
          ) : undefined
        }
      />
      <div className="p-4 sm:p-6">
        <div className="mx-auto w-full max-w-5xl">
          {q.isLoading ? (
            <Loading label="Loading agents" />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : d ? (
            <>
              <p className="mb-5 max-w-3xl text-[17px] leading-snug text-[var(--ks-ink)]">
                {d.line}
              </p>

              <div
                role="group"
                aria-label="Filter by agent"
                className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
              >
                {d.agents.map(a => {
                  const Icon = ICONS[a.key];
                  const on = agent === a.key;
                  return (
                    <button
                      key={a.key}
                      type="button"
                      aria-pressed={on}
                      title={a.blurb}
                      onClick={() => set("agent", on ? null : a.key)}
                      className={cn(
                        "min-h-[88px] rounded-md border bg-[var(--ks-paper)] p-3 text-left transition-colors hover:border-[var(--ks-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ks-accent-ink)]",
                        on
                          ? "border-[var(--ks-accent-ink)] ring-1 ring-[var(--ks-accent-ink)]"
                          : "border-[var(--ks-rule)]"
                      )}
                    >
                      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ks-ink)]">
                        <Icon className="size-4 shrink-0" aria-hidden />
                        <span className="truncate">{a.name}</span>
                      </span>
                      {a.live ? (
                        a.open ? (
                          <span className="mt-2 block text-[13px] text-[var(--ks-ink)]">
                            <span className="num text-xl font-semibold">
                              {a.waiting}
                            </span>{" "}
                            waiting
                            {a.risks > 0 && (
                              <>
                                {" · "}
                                <span className="font-semibold">
                                  {a.risks}
                                </span>{" "}
                                {a.risks === 1 ? "risk" : "risks"}
                              </>
                            )}
                          </span>
                        ) : (
                          <span className="mt-2 block text-[13px] text-muted-foreground">
                            Nothing waiting
                          </span>
                        )
                      ) : (
                        <span className="mt-2 block text-[13px] text-muted-foreground">
                          Coming next
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <JobHealthBar health={d.health} />

              {chain && (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-bone)] px-3 py-2 text-sm">
                  <Link2 className="size-4" aria-hidden />
                  Showing one linked risk and its links.
                  <Button
                    size="sm"
                    variant="link"
                    onClick={() => set("chain", null)}
                  >
                    Show everything
                  </Button>
                </div>
              )}

              <TabStrip
                className="mt-6"
                active={tab}
                onSelect={k => set("tab", k === "needs" ? null : k)}
                tabs={[
                  {
                    key: "needs",
                    label: "Needs you",
                    badge: d.needsYou.length ? (
                      <Pill tone="amber">{filter(d.needsYou).length}</Pill>
                    ) : undefined,
                  },
                  {
                    key: "watching",
                    label: "Watching",
                    badge: d.risks.length ? (
                      <Pill>{filter(d.risks).length}</Pill>
                    ) : undefined,
                  },
                  { key: "done", label: "Decided" },
                ]}
              />
              <div className="rounded-b-md border border-t-0 border-[var(--ks-rule)] bg-[var(--ks-paper)]">
                {shown.length === 0 ? (
                  <EmptyState
                    className="py-10"
                    title={
                      tab === "needs"
                        ? "Nothing needs your decision"
                        : tab === "watching"
                          ? "No risks open"
                          : "Nothing decided in the last week"
                    }
                    body={
                      tab === "needs"
                        ? "When an agent has an action to propose, it shows here with a need-by date and why."
                        : tab === "watching"
                          ? "Risks the agents find but cannot act on show here until they clear."
                          : "Approved and dismissed proposals stay here for a week."
                    }
                  />
                ) : (
                  <ul className="divide-y divide-[var(--ks-rule-soft)]">
                    {shown.map(item => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        onShowChain={
                          item.chainKey && !chain
                            ? () => set("chain", item.chainKey)
                            : undefined
                        }
                      />
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function JobHealthBar({
  health,
}: {
  health: { active: number; at_risk: number; watch: number; healthy: number };
}) {
  const total = Math.max(1, health.active);
  const segs = [
    {
      key: "at_risk",
      n: health.at_risk,
      label: "At risk",
      color: "var(--ks-red)",
    },
    {
      key: "watch",
      n: health.watch,
      label: "To watch",
      color: "var(--ks-amber)",
    },
    {
      key: "healthy",
      n: health.healthy,
      label: "Healthy",
      color: "var(--ks-green)",
    },
  ];
  return (
    <section
      aria-label="Job health"
      className="flex flex-col gap-3 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-4 py-3 md:flex-row md:items-center"
    >
      <span className="shrink-0 text-sm font-semibold text-[var(--ks-ink)]">
        Job health{" "}
        <span className="font-normal text-muted-foreground">
          {health.active} active
        </span>
      </span>
      <span
        aria-hidden
        className="flex h-2.5 w-full min-w-0 flex-1 overflow-hidden rounded-full md:w-auto bg-[var(--ks-rule-soft)]"
      >
        {segs.map(s =>
          s.n ? (
            <span
              key={s.key}
              style={{ width: `${(s.n / total) * 100}%`, background: s.color }}
            />
          ) : null
        )}
      </span>
      <span className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-[13px]">
        {segs.map(s => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2 rounded-full"
              style={{ background: s.color }}
            />
            <span className="num font-semibold">{s.n}</span> {s.label}
          </span>
        ))}
      </span>
    </section>
  );
}

function ItemRow({
  item,
  onShowChain,
}: {
  item: AgentItemView;
  onShowChain?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const decide = trpc.agents.decide.useMutation({
    onSuccess: r => {
      utils.agents.home.invalidate();
      if (r.status === "failed") toast.error(r.result ?? "The action failed.");
      else if (r.result) toast.success(r.result);
      else
        toast.success(
          "Dismissed. It comes back if the condition clears and returns."
        );
    },
    onError: e => {
      utils.agents.home.invalidate();
      toast.error(errMsg(e));
    },
  });
  const pending = item.status === "open" || item.status === "failed";
  const Icon = ICONS[item.agent];
  return (
    <li className="px-4 py-3">
      <div className="flex gap-3">
        <span
          aria-hidden
          className={cn(
            "mt-1.5 size-2 shrink-0 rounded-full",
            item.severity === "high"
              ? "bg-[var(--ks-red)]"
              : item.severity === "medium"
                ? "bg-[var(--ks-amber)]"
                : "bg-[var(--ks-muted)]"
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Icon className="size-3.5" aria-hidden />
              {AGENTS[item.agent].name}
            </span>
            {item.projectCode || item.projectName ? (
              <span className="num font-semibold text-[var(--ks-accent-ink)]">
                {item.projectCode ?? item.projectName}
              </span>
            ) : (
              <span>All jobs</span>
            )}
            {item.needBy && pending && <span>Due {fmtDate(item.needBy)}</span>}
            {item.ownerName && <span>Owner {item.ownerName}</span>}
            {item.dollarsAtRisk != null && (
              <span className="num">
                {fmtMoney(item.dollarsAtRisk)} at risk
              </span>
            )}
            {item.costPerDay != null && (
              <span className="num">{fmtMoney(item.costPerDay)} a day</span>
            )}
            {item.score > 0 && (
              <span className="num" title={item.scoreWhy ?? undefined}>
                Score {item.score}
              </span>
            )}
            <span className="sr-only">Severity {item.severity}</span>
          </div>
          <p className="mt-0.5 text-sm font-medium text-[var(--ks-ink)]">
            {item.title}
          </p>
          {item.detail && (
            <p className="text-[13px] text-muted-foreground">{item.detail}</p>
          )}
          {item.status === "failed" && item.result && (
            <p className="mt-1 text-[13px] text-destructive">{item.result}</p>
          )}
          {!pending && (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {item.status === "done"
                ? `Approved${item.decidedByName ? ` by ${item.decidedByName}` : ""} ${fmtDateTime(item.decidedAt)}. ${item.result ?? ""}`
                : item.status === "dismissed"
                  ? `Dismissed${item.decidedByName ? ` by ${item.decidedByName}` : ""} ${fmtDateTime(item.decidedAt)}.`
                  : `Cleared. Decided ${fmtDateTime(item.decidedAt)}.`}
            </p>
          )}
          {item.links && (
            <ol
              aria-label="Links in this risk"
              className="mt-2 grid gap-1.5 md:grid-cols-3"
            >
              {item.links.map(l => (
                <li
                  key={l.stage}
                  className={cn(
                    "rounded-md border px-2.5 py-2 text-[13px]",
                    l.ok
                      ? "border-[var(--ks-rule)]"
                      : "border-[var(--ks-red)] bg-[var(--ks-bone)]"
                  )}
                >
                  <span className="flex items-center gap-1.5 font-semibold text-[var(--ks-ink)]">
                    {l.ok ? (
                      <CircleCheck
                        className="size-4 text-[var(--ks-green)]"
                        aria-hidden
                      />
                    ) : (
                      <CircleX
                        className="size-4 text-[var(--ks-red)]"
                        aria-hidden
                      />
                    )}
                    {CHAIN_STAGES[l.stage]}
                    <span className="sr-only">{l.ok ? "holds" : "broken"}</span>
                  </span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {l.text}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {open && (
            <div className="mt-2 rounded-md bg-[var(--ks-bone)] px-3 py-2 text-[13px] leading-relaxed text-[var(--ks-ink)]">
              <p className="whitespace-pre-line">{item.why}</p>
              {(item.scoreWhy || item.costPerDay != null) && (
                <p className="mt-2 text-muted-foreground">
                  {item.scoreWhy
                    ? `Ranked ${item.score} of 100: ${item.scoreWhy}.`
                    : ""}
                  {item.floatDays != null
                    ? ` Least float on the work it holds: ${Math.round(item.floatDays)} days.`
                    : ""}
                  {item.costPerDay != null
                    ? ` A day's delay costs about ${fmtMoney(item.costPerDay)} in field labor and equipment on this job.`
                    : ""}
                </p>
              )}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {pending && item.actionLabel && item.canDecide && (
              <>
                <Button
                  size="sm"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({ id: item.id, decision: "approve" })
                  }
                >
                  {item.status === "failed" ? "Try again" : item.actionLabel}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({ id: item.id, decision: "dismiss" })
                  }
                >
                  Dismiss
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={open}
              onClick={() => setOpen(v => !v)}
            >
              {open ? (
                <ChevronDown className="size-4" aria-hidden />
              ) : (
                <ChevronRight className="size-4" aria-hidden />
              )}
              Why?
            </Button>
            {item.link && (
              <Button size="sm" variant="link" asChild>
                <Link href={item.link}>Open</Link>
              </Button>
            )}
            {onShowChain && (
              <Button size="sm" variant="ghost" onClick={onShowChain}>
                <Link2 className="size-4" aria-hidden />
                {item.agent === "chain"
                  ? "Show its links"
                  : "Part of a linked risk"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}
