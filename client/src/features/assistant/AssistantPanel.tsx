import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { errMsg, fmtMoney } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Loader2, Send, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Markdownish, safeHref } from "./Markdownish";
import { toast } from "sonner";
import { useLocation } from "wouter";

type Msg = {
  role: "user" | "assistant";
  content: string;
  tools?: string[];
  saved?: { id: number; body: string }[];
  sources?: { title: string; url: string }[];
  error?: boolean;
};
type Note = {
  id: number;
  kind: string;
  scope: string;
  body: string;
  status: string;
  source: string;
  financial: boolean;
  jobLabel: string | null;
  dueDate: string | null;
  createdAt: string | Date;
  canChange: boolean;
};
const KIND_LABEL: Record<string, string> = {
  preference: "Preferences",
  decision: "Decisions",
  watch: "Watch items",
  fact: "Facts",
  session: "Session notes",
};
/** Things a PM actually asks, by situation. The first group changes with whether a job is open. */
const STARTERS_JOB = [
  "Where does this job stand, and what needs my attention this week?",
  "Which pieces are erected but not bolted?",
  "Draft the weekly progress report to the GC for this job.",
  "What is open on RFIs, submittals and change orders, and what is overdue?",
  "Summarize billing: SOV, last pay application and balance to finish.",
];
const STARTERS_ALL = [
  "How are all my jobs doing? Rank them by risk.",
  "What is waiting on me: approvals, overdue items and watch items?",
  "Build me a two-week look-ahead across jobs.",
  "Where is crew or equipment double-booked in the next four weeks?",
];
const STARTERS_TRADE = [
  "What does OSHA Subpart R require before we release the hoist line on a beam?",
  "Draft a delay notice for late steel deliveries; ask me for what you need.",
];

/** The conversation survives closing the panel and moving between screens; it ends with the browser tab. */
const STORE_KEY = "sb-assistant-chat";
function loadStored(): Msg[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed
          .filter(
            m =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string"
          )
          .slice(-60)
      : [];
  } catch {
    return [];
  }
}
function store(messages: Msg[]) {
  try {
    if (messages.length)
      sessionStorage.setItem(STORE_KEY, JSON.stringify(messages.slice(-60)));
    else sessionStorage.removeItem(STORE_KEY);
  } catch {
    // Storage blocked or full: the conversation simply lives in memory for this panel.
  }
}

/** Job id from the address bar, so the assistant knows which job is open. */
function useOpenJobId(): number | null {
  const [location] = useLocation();
  const m = /^\/jobs\/(\d+)/.exec(location);
  return m ? Number(m[1]) : null;
}

/** Top-bar button + side panel. Renders nothing unless the assistant is turned on for this account. */
export function AssistantButton() {
  const status = trpc.assistant.status.useQuery(undefined, {
    staleTime: 60_000,
  });
  const [open, setOpen] = useState(false);
  if (!status.data?.enabled) return null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Assistant"
            onClick={() => setOpen(true)}
            className="flex size-9 items-center justify-center rounded-lg text-[var(--ks-ink-2)] hover:bg-[var(--ks-gray-soft)]"
          >
            <Sparkles className="size-[18px]" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Assistant</TooltipContent>
      </Tooltip>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-[640px]"
        >
          <AssistantBody
            status={status.data}
            onSpend={() => void status.refetch()}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}

function AssistantBody({
  status,
  onSpend,
}: {
  status: {
    configured: boolean;
    usedUsd: number;
    budgetUsd: number;
    model: string;
    webSearch?: boolean;
  };
  onSpend: () => void;
}) {
  const [tab, setTab] = useState<"chat" | "memory">("chat");
  const projectId = useOpenJobId();
  return (
    <>
      <SheetHeader className="border-b border-[var(--ks-rule)] p-3">
        <SheetTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4" /> Assistant
        </SheetTitle>
        <SheetDescription className="text-xs">
          Your project assistant: answers from live job data, reads drawings and
          documents, drafts letters and reports
          {status.webSearch ? ", and searches the web" : ""}. It cannot change
          job records.{" "}
          {projectId
            ? "Using the job you have open."
            : "No job open; ask about any job by number or name."}{" "}
          About {fmtMoney(status.usedUsd, { cents: true })} of{" "}
          {fmtMoney(status.budgetUsd)} used this month.
        </SheetDescription>
        <div role="tablist" className="mt-2 flex gap-1">
          {(["chat", "memory"] as const).map(t => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "min-h-9 rounded px-3 text-sm",
                tab === t
                  ? "bg-[var(--ks-gray-soft)] font-medium"
                  : "text-[var(--ks-muted)]"
              )}
            >
              {t === "chat" ? "Chat" : "What it remembers"}
            </button>
          ))}
        </div>
      </SheetHeader>
      {/* Chat stays mounted so the conversation survives a look at the memory tab. */}
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          tab === "chat" ? "flex" : "hidden"
        )}
      >
        <Chat
          projectId={projectId}
          configured={status.configured}
          webSearch={!!status.webSearch}
          onSpend={onSpend}
        />
      </div>
      {tab === "memory" && <Memory />}
    </>
  );
}

function Chat({
  projectId,
  configured,
  webSearch,
  onSpend,
}: {
  projectId: number | null;
  configured: boolean;
  webSearch: boolean;
  onSpend: () => void;
}) {
  const [messages, setMessages] = useState<Msg[]>(loadStored);
  useEffect(() => store(messages), [messages]);
  const [text, setText] = useState("");
  const utils = trpc.useUtils();
  const endRef = useRef<HTMLDivElement>(null);
  // A turn runs on the server in the background; this polls for its answer (a long turn outlasts a held request).
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const fail = (e: unknown) =>
    setMessages(m => [
      ...m,
      { role: "assistant", content: errMsg(e), error: true },
    ]);
  const start = trpc.assistant.chatStart.useMutation({
    onSuccess: r => {
      setStartedAt(Date.now());
      setPendingId(r.id);
    },
    onError: fail,
  });
  const turn = trpc.assistant.chatGet.useQuery(
    { id: pendingId ?? "" },
    {
      enabled: !!pendingId,
      refetchInterval: 2000,
      refetchOnWindowFocus: false,
      gcTime: 0,
      retry: (count, e) =>
        count < 5 &&
        (e as { data?: { code?: string } })?.data?.code !== "NOT_FOUND",
    }
  );
  useEffect(() => {
    if (!pendingId) return;
    const r = turn.data;
    if (r?.status === "done") {
      setPendingId(null);
      setMessages(m => [
        ...m,
        {
          role: "assistant",
          content: r.result.reply,
          tools: r.result.tools,
          saved: r.result.saved,
          sources: r.result.sources,
        },
      ]);
      if (r.result.saved.length) void utils.assistant.memory.invalidate();
      onSpend();
    } else if (r?.status === "failed") {
      setPendingId(null);
      setMessages(m => [
        ...m,
        { role: "assistant", content: r.error.message, error: true },
      ]);
      onSpend();
    } else if (turn.error) {
      setPendingId(null);
      fail(turn.error);
    } else if (Date.now() - startedAt > 10 * 60_000) {
      setPendingId(null);
      fail(
        new Error(
          "No answer after 10 minutes. Ask again, or narrow the question."
        )
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn.data, turn.error, turn.dataUpdatedAt, pendingId]);
  const busy = start.isPending || !!pendingId;
  // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect must return nothing or a cleanup.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  const send = (raw: string) => {
    const content = raw.trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user" as const, content }];
    setMessages(next);
    setText("");
    // Errors shown in the thread are not part of the conversation sent back.
    start.mutate({
      projectId,
      messages: next
        .filter(m => !m.error)
        .slice(-30)
        .map(m => ({ role: m.role, content: m.content })),
    });
  };

  if (!configured)
    return (
      <div className="p-4 text-sm">
        <p className="font-medium">The assistant needs an API key.</p>
        <p className="mt-1 text-[var(--ks-muted)]">
          Create a key at console.anthropic.com, then add it in Railway → web →
          Variables as ANTHROPIC_API_KEY. The app restarts and this panel turns
          on.
        </p>
      </div>
    );
  return (
    <>
      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
        aria-live="polite"
      >
        {!messages.length && (
          <div className="space-y-3 text-sm text-[var(--ks-muted)]">
            <p>
              Ask anything: a job's status, schedule, costs, billing, drawings,
              RFIs, crews or deliveries; what a spec, contract or sheet says;
              code and trade questions
              {webSearch ? "; weather or anything current" : ""}. Ask for a
              draft and it writes it from the job's real data. Say "remember…"
              to save a note, or "watch…" with a date to get a reminder.
            </p>
            {[
              [
                projectId ? "This job" : "Your jobs",
                projectId ? STARTERS_JOB : STARTERS_ALL,
              ],
              [
                projectId ? "Your jobs" : "Trade and paperwork",
                projectId ? STARTERS_ALL.slice(0, 2) : STARTERS_TRADE,
              ],
            ].map(([label, items]) => (
              <div key={label as string}>
                <p className="label-caps mb-1">{label as string}</p>
                <div className="flex flex-wrap gap-2">
                  {(items as string[]).map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="min-h-9 rounded border border-[var(--ks-rule)] px-2 py-1 text-left text-xs text-[var(--ks-ink)] hover:bg-[var(--ks-gray-soft)]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div
            key={i}
            className={cn(
              "flex",
              m.role === "user" ? "justify-end" : "justify-start"
            )}
          >
            <div
              className={cn(
                "max-w-[92%] rounded px-3 py-2 text-sm",
                m.role === "user"
                  ? "bg-[var(--ks-blue)] text-white"
                  : "border border-[var(--ks-rule)] bg-[var(--ks-surface)]",
                m.error && "border-[var(--ks-red)]"
              )}
            >
              {m.role === "assistant" && !m.error ? (
                <Markdownish text={m.content} />
              ) : (
                <p className="whitespace-pre-wrap">{m.content}</p>
              )}
              {!!m.sources?.length && (
                <div className="mt-2 border-t border-[var(--ks-rule)] pt-1 text-xs">
                  <p className="text-[var(--ks-muted)]">Web sources</p>
                  <ol className="list-decimal pl-4">
                    {m.sources.map(source => {
                      const href = safeHref(source.url);
                      return (
                        <li key={source.url}>
                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="break-words text-[var(--ks-blue)] underline underline-offset-2"
                            >
                              {source.title}
                            </a>
                          ) : (
                            source.title
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
              {!!m.tools?.length && (
                <p className="mt-1 text-xs text-[var(--ks-muted)]">
                  Looked up: {m.tools.join(" · ")}
                </p>
              )}
              {m.role === "assistant" && !m.error && (
                <button
                  type="button"
                  className="mt-1 text-xs text-[var(--ks-blue)] hover:underline"
                  onClick={() =>
                    void navigator.clipboard.writeText(m.content).then(
                      () => toast.success("Answer copied."),
                      () => {}
                    )
                  }
                >
                  Copy answer
                </button>
              )}
              {m.saved?.map(s => (
                <p key={s.id} className="mt-1 text-xs text-[var(--ks-muted)]">
                  Saved to memory: {s.body}
                </p>
              ))}
            </div>
          </div>
        ))}
        {busy && (
          <p className="flex items-center gap-2 text-xs text-[var(--ks-muted)]">
            <Loader2 className="size-3 animate-spin" /> Working on it… long
            questions can take a minute.
          </p>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="flex items-end gap-2 border-t border-[var(--ks-rule)] p-3"
        onSubmit={e => {
          e.preventDefault();
          send(text);
        }}
      >
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(text);
            }
          }}
          rows={2}
          maxLength={8000}
          placeholder="Ask anything, or ask for a draft"
          aria-label="Message the assistant"
          className="min-h-10 flex-1 resize-none rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 text-sm"
        />
        <Button
          type="submit"
          size="icon"
          disabled={!text.trim() || busy}
          aria-label="Send"
        >
          <Send className="size-4" />
        </Button>
        {messages.length > 0 && (
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label="Clear conversation"
            disabled={busy}
            onClick={() => setMessages([])}
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </form>
    </>
  );
}

function Memory() {
  const utils = trpc.useUtils();
  const list = trpc.assistant.memory.list.useQuery();
  const done = () => void utils.assistant.memory.invalidate();
  const opts = {
    onSuccess: done,
    onError: (e: unknown) => void toast.error(errMsg(e)),
  };
  const remove = trpc.assistant.memory.remove.useMutation(opts);
  const resolve = trpc.assistant.memory.resolve.useMutation(opts);
  const correct = trpc.assistant.memory.correct.useMutation({
    ...opts,
    onSuccess: () => {
      done();
      setEditing(null);
    },
  });
  const removeAll = trpc.assistant.memory.removeAllMine.useMutation({
    onSuccess: r => {
      done();
      toast.success(`Deleted ${r.deleted} personal note(s).`);
    },
    onError: opts.onError,
  });
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(
    null
  );
  const notes = (list.data ?? []) as Note[];
  const groups = useMemo(
    () =>
      Object.keys(KIND_LABEL)
        .map(k => [k, notes.filter(n => n.kind === k)] as const)
        .filter(([, v]) => v.length),
    [notes]
  );

  const exportCsv = () => {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      [
        "id",
        "kind",
        "scope",
        "job",
        "note",
        "status",
        "source",
        "due",
        "created",
      ],
      ...notes.map(n => [
        n.id,
        n.kind,
        n.scope,
        n.jobLabel,
        n.body,
        n.status,
        n.source,
        n.dueDate,
        new Date(n.createdAt).toISOString(),
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob([rows.map(r => r.map(q).join(",")).join("\r\n")], {
        type: "text/csv",
      })
    );
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: "assistant-memory.csv",
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 text-sm">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="flex-1 text-xs text-[var(--ks-muted)]">
          Everything the assistant keeps that you can see. It never stores job
          numbers that live in the app, passwords, or worker pay.
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={!notes.length}
          onClick={exportCsv}
        >
          Export CSV
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={removeAll.isPending || !notes.some(n => n.scope === "user")}
          onClick={() => {
            if (
              window.prompt(
                "Delete all of your personal notes (preferences and session notes)? Job and company notes stay. Type DELETE to confirm."
              ) === "DELETE"
            )
              removeAll.mutate({ confirm: "DELETE" });
          }}
        >
          Delete my notes
        </Button>
      </div>
      {list.isLoading && <p className="text-[var(--ks-muted)]">Loading…</p>}
      {!list.isLoading && !notes.length && (
        <p className="text-[var(--ks-muted)]">
          Nothing saved yet. In chat, say “remember…” or “watch… by Friday”.
        </p>
      )}
      {groups.map(([kind, items]) => (
        <section key={kind} className="mb-4">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--ks-muted)]">
            {KIND_LABEL[kind]} ({items.length})
          </h3>
          <ul className="space-y-2">
            {items.map(n => (
              <li
                key={n.id}
                className="rounded border border-[var(--ks-rule)] p-2"
              >
                {editing?.id === n.id ? (
                  <div className="space-y-2">
                    <textarea
                      value={editing.body}
                      onChange={e =>
                        setEditing({ id: n.id, body: e.target.value })
                      }
                      rows={3}
                      maxLength={600}
                      aria-label="Corrected note"
                      className="w-full rounded border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 text-sm"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={
                          correct.isPending || editing.body.trim().length < 4
                        }
                        onClick={() => correct.mutate(editing)}
                      >
                        Save correction
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p>{n.body}</p>
                    <p className="mt-1 text-xs text-[var(--ks-muted)]">
                      {[
                        n.scope === "user"
                          ? "Only you"
                          : n.scope === "job"
                            ? (n.jobLabel ?? "Job")
                            : "Company-wide",
                        n.dueDate && `remind ${n.dueDate}`,
                        n.financial && "financial",
                        n.status === "pending" && "suggestion, not used yet",
                        new Date(n.createdAt).toLocaleDateString(),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {n.canChange && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {n.kind === "watch" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={resolve.isPending}
                            onClick={() => resolve.mutate({ id: n.id })}
                          >
                            Mark done
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditing({ id: n.id, body: n.body })}
                        >
                          Correct
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate({ id: n.id })}
                        >
                          Delete
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
