import { useState } from "react";
import { Link } from "wouter";
import {
  AlarmClock,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Construction,
  DollarSign,
  FileQuestion,
  HardHat,
  Layers,
  Link2,
  ShieldCheck,
  Truck,
  UserRoundCheck,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { errMsg, fmtDate, fmtDateTime } from "@/lib/format";
import { confirmAction } from "@/components/ks/confirmAction";
import { EmptyState } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  AGENTS,
  CHAIN_STAGES,
  DISMISS_REASONS,
  DISMISS_REASON_KEYS,
  fmtMoney,
  REOPEN_MINUTES,
  type AgentItemView,
  type AgentKey,
  type DismissReason,
} from "@shared/agents";

export const AGENT_ICONS: Record<AgentKey, LucideIcon> = {
  schedule: CalendarClock,
  crew: HardHat,
  delivery: Truck,
  drawings: Layers,
  financial: DollarSign,
  logs: FileQuestion,
  chain: Link2,
  equipment: Construction,
  safety: ShieldCheck,
};

export type SnoozeChoice = { label: string; until: string };

/** Every screen that lists agent findings shows the same queues: refresh them all after a change. */
export function useAgentRefresh() {
  const utils = trpc.useUtils();
  return () => {
    void utils.agents.home.invalidate();
    void utils.agents.forJob.invalidate();
    void utils.ref.badges.invalidate();
  };
}

/** A list of agent findings with the same rows and controls wherever it is shown. */
export function AgentItemList({
  items,
  today,
  snoozeChoices,
  empty,
  onShowChain,
}: {
  items: AgentItemView[];
  today: string;
  snoozeChoices: SnoozeChoice[];
  empty: { title: string; body: string };
  onShowChain?: (item: AgentItemView) => (() => void) | undefined;
}) {
  if (!items.length)
    return (
      <EmptyState className="py-10" title={empty.title} body={empty.body} />
    );
  return (
    <ul className="divide-y divide-[var(--ks-rule-soft)]">
      {items.map(item => (
        <AgentItemRow
          key={item.id}
          item={item}
          today={today}
          snoozeChoices={snoozeChoices}
          onShowChain={onShowChain?.(item)}
        />
      ))}
    </ul>
  );
}

export function AgentItemRow({
  item,
  today,
  snoozeChoices,
  onShowChain,
}: {
  item: AgentItemView;
  today: string;
  snoozeChoices: SnoozeChoice[];
  onShowChain?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [handOff, setHandOff] = useState(false);
  const refresh = useAgentRefresh();
  const fail = (e: unknown) => {
    refresh();
    toast.error(errMsg(e));
  };
  const reopen = trpc.agents.reopen.useMutation({
    onSuccess: () => {
      refresh();
      toast.success("Put back in the queue.");
    },
    onError: fail,
  });
  const decide = trpc.agents.decide.useMutation({
    onSuccess: r => {
      refresh();
      if (r.status === "failed") toast.error(r.result ?? "The action failed.");
      else if (r.result) toast.success(r.result);
      else
        toast.success(
          "Dismissed. It comes back if the condition clears and returns.",
          {
            description: `You can undo this for ${REOPEN_MINUTES} minutes.`,
            action: {
              label: "Undo",
              onClick: () => reopen.mutate({ id: item.id }),
            },
          }
        );
    },
    onError: fail,
  });
  const snooze = trpc.agents.snooze.useMutation({
    onSuccess: r => {
      refresh();
      toast.success(
        r.snoozedUntil
          ? `Snoozed until ${fmtDate(r.snoozedUntil)}. It comes back sooner if it gets worse.`
          : "Back in the queue."
      );
    },
    onError: fail,
  });
  const assign = trpc.agents.assign.useMutation({
    onSuccess: r => {
      refresh();
      toast.success(
        r.assignedUserId
          ? `Handed to ${r.assignedName ?? "them"}. They have been told.`
          : "Taken back."
      );
    },
    onError: fail,
  });
  const people = trpc.agents.assignees.useQuery(
    { id: item.id },
    { enabled: handOff, staleTime: 60_000, retry: false }
  );
  const pending = item.status === "open" || item.status === "failed";
  const snoozed =
    pending && item.snoozedUntil != null && item.snoozedUntil > today;
  const busy =
    decide.isPending ||
    snooze.isPending ||
    assign.isPending ||
    reopen.isPending;
  async function snoozeTo(until: string) {
    const past = item.needBy != null && until > item.needBy;
    if (
      past &&
      !(await confirmAction({
        title: "Snooze past the need-by day?",
        body: `A decision is needed by ${fmtDate(item.needBy)}. Snoozing to ${fmtDate(until)} hides it until after that.`,
        confirmLabel: "Snooze anyway",
        destructive: false,
      }))
    )
      return;
    snooze.mutate({ id: item.id, until, pastNeedBy: past });
  }
  const dismiss = (reason: DismissReason) =>
    decide.mutate({ id: item.id, decision: "dismiss", reason });
  const Icon = AGENT_ICONS[item.agent];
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
            {item.assignedName ? (
              <span>
                Handed to {item.assignedToMe ? "you" : item.assignedName}
              </span>
            ) : (
              item.ownerName && <span>Owner {item.ownerName}</span>
            )}
            {snoozed && <span>Snoozed until {fmtDate(item.snoozedUntil)}</span>}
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
                  ? `Dismissed${item.decidedByName ? ` by ${item.decidedByName}` : ""} ${fmtDateTime(item.decidedAt)}.${item.decisionReason ? ` ${DISMISS_REASONS[item.decisionReason]}.` : ""}${item.decisionNote ? ` ${item.decisionNote}` : ""}`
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
            {pending && !snoozed && item.actionLabel && item.canDecide && (
              <>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    decide.mutate({ id: item.id, decision: "approve" })
                  }
                >
                  {item.status === "failed" ? "Try again" : item.actionLabel}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" disabled={busy}>
                      Dismiss
                      <ChevronDown className="size-4" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuLabel>Why set it aside?</DropdownMenuLabel>
                    {DISMISS_REASON_KEYS.map(k => (
                      <DropdownMenuItem key={k} onSelect={() => dismiss(k)}>
                        {DISMISS_REASONS[k]}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
            {pending && item.canDecide && !snoozed && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" disabled={busy}>
                    <AlarmClock className="size-4" aria-hidden />
                    Snooze
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>Bring it back</DropdownMenuLabel>
                  {snoozeChoices.map(c => (
                    <DropdownMenuItem
                      key={c.until}
                      onSelect={() => void snoozeTo(c.until)}
                    >
                      {c.label}
                      <span className="ml-auto pl-4 text-muted-foreground">
                        {fmtDate(c.until)}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {snoozed && item.canDecide && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => snooze.mutate({ id: item.id, until: null })}
              >
                Wake now
              </Button>
            )}
            {pending && item.canDecide && (
              <DropdownMenu open={handOff} onOpenChange={setHandOff}>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" disabled={busy}>
                    <UserRoundCheck className="size-4" aria-hidden />
                    Hand off
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="max-h-72 overflow-y-auto"
                >
                  <DropdownMenuLabel>Hand to</DropdownMenuLabel>
                  {people.isLoading ? (
                    <DropdownMenuItem disabled>Loading people</DropdownMenuItem>
                  ) : people.error ? (
                    <DropdownMenuItem disabled>
                      {errMsg(people.error)}
                    </DropdownMenuItem>
                  ) : (people.data ?? []).filter(
                      p => p.id !== item.assignedUserId
                    ).length === 0 ? (
                    <DropdownMenuItem disabled>
                      Nobody else can decide this on this job
                    </DropdownMenuItem>
                  ) : (
                    (people.data ?? [])
                      .filter(p => p.id !== item.assignedUserId)
                      .map(p => (
                        <DropdownMenuItem
                          key={p.id}
                          onSelect={() =>
                            assign.mutate({ id: item.id, userId: p.id })
                          }
                        >
                          {p.name}
                        </DropdownMenuItem>
                      ))
                  )}
                  {item.assignedUserId != null && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() =>
                          assign.mutate({ id: item.id, userId: null })
                        }
                      >
                        Take it back
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {item.canReopen && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => reopen.mutate({ id: item.id })}
              >
                Undo dismiss
              </Button>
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
