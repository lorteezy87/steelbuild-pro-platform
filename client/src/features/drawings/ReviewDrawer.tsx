/**
 * Drawings → Assistant review (F16). Pick sheets, run a review, read the findings with their sheet / detail
 * references, and turn chosen findings into RFI drafts in the RFI log (state Draft, never submitted).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { ExternalLink, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ConfirmButton,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import { EmptyState, Loading } from "@/components/ks/Layout";
import { Pill, type Tone } from "@/components/ks/Status";
import { errMsg, fmtDateTime } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  MAX_REVIEW_SHEETS,
  REVIEW_CATEGORIES,
  REVIEW_STAGES,
  SEVERITY_LABEL,
  draftBlocker,
  reviewSummaryText,
  type ReviewFinding,
  type ReviewStage,
  sheetKey,
} from "@shared/drawingReview";
import type { Register, Sheet } from "./model";

type Review = RouterOutputs["assistant"]["review"]["get"];

const SEV_TONE: Record<ReviewFinding["severity"], Tone> = {
  critical: "red",
  major: "orange",
  minor: "amber",
  note: "gray",
};
const MODE: Record<string, [string, Tone]> = {
  visual: ["Sheet + text", "green"],
  text: ["Text only", "amber"],
  skipped: ["Not read", "red"],
};
const hasDrawing = (s: Sheet) => s.revs.some(r => r.url || r.previewUrl);

export function ReviewDrawer({
  reg,
  initialSheetIds,
  hidden,
  onClose,
  onOpenSheet,
}: {
  reg: Register & { projectId: number };
  /** Kept mounted (and its place kept) while a sheet is open in the viewer. */
  hidden?: boolean;
  initialSheetIds: number[];
  onClose: () => void;
  onOpenSheet: (sheetId: number) => void;
}) {
  const status = trpc.assistant.status.useQuery(undefined, {
    staleTime: 60_000,
  });
  const list = trpc.assistant.review.list.useQuery(
    { projectId: reg.projectId },
    { enabled: !!status.data?.enabled }
  );
  const [view, setView] = useState<"new" | "list" | number>(
    initialSheetIds.length ? "new" : "list"
  );
  const configured = status.data?.enabled && status.data.configured;

  return (
    <RecordDrawer
      open={!hidden}
      onOpenChange={o => !o && onClose()}
      width={860}
      eyebrow="Assistant"
      title={
        <span className="flex items-center gap-2">
          <Sparkles className="size-5 text-[var(--ks-accent)]" /> Drawing review
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant={view === "new" ? "secondary" : "outline"}
            onClick={() => setView("new")}
          >
            New review
          </Button>
          <Button
            size="sm"
            variant={view === "list" ? "secondary" : "outline"}
            onClick={() => setView("list")}
          >
            Past reviews{list.data?.length ? ` · ${list.data.length}` : ""}
          </Button>
        </>
      }
    >
      {status.isLoading ? (
        <Loading />
      ) : !status.data?.enabled ? (
        <EmptyState title="The assistant is not turned on for your account." />
      ) : !configured ? (
        <EmptyState
          title="The assistant has no API key yet"
          body="Set ANTHROPIC_API_KEY on the web service (Railway → web → Variables)."
        />
      ) : view === "new" ? (
        <NewReview
          reg={reg}
          initialSheetIds={initialSheetIds}
          onDone={id => setView(id)}
        />
      ) : view === "list" ? (
        <ReviewList
          reviews={list.data}
          loading={list.isLoading}
          onOpen={id => setView(id)}
          onNew={() => setView("new")}
        />
      ) : (
        <ReviewView
          reg={reg}
          reviewId={view}
          onOpenSheet={onOpenSheet}
          onDeleted={() => setView("list")}
        />
      )}
    </RecordDrawer>
  );
}

function NewReview({
  reg,
  initialSheetIds,
  onDone,
}: {
  reg: Register & { projectId: number };
  initialSheetIds: number[];
  onDone: (id: number) => void;
}) {
  const utils = trpc.useUtils();
  const candidates = useMemo(
    () =>
      reg.sheets.filter(hasDrawing).sort((a, b) =>
        a.sheetNumber.localeCompare(b.sheetNumber, undefined, {
          numeric: true,
        })
      ),
    [reg.sheets]
  );
  const [picked, setPicked] = useState<Set<number>>(
    () =>
      new Set(
        candidates
          .filter(s => initialSheetIds.includes(s.id))
          .slice(0, MAX_REVIEW_SHEETS)
          .map(s => s.id)
      )
  );
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<ReviewStage>("unknown");
  const [focus, setFocus] = useState("");
  const [visual, setVisual] = useState(true);
  const start = trpc.assistant.review.start.useMutation({
    onSuccess: r => {
      void utils.assistant.review.list.invalidate({ projectId: reg.projectId });
      void utils.assistant.status.invalidate();
      toast.success(
        "Review started. It usually takes 1 to 4 minutes; you can close this and come back."
      );
      onDone(r.id);
    },
    onError: e => toast.error(errMsg(e), { duration: 9000 }),
  });
  const q = search.trim().toLowerCase();
  const shown = candidates.filter(
    s => !q || `${s.sheetNumber} ${s.title ?? ""}`.toLowerCase().includes(q)
  );
  const missing = reg.sheets.length - candidates.length;
  const over = picked.size > MAX_REVIEW_SHEETS;
  const toggle = (id: number, on: boolean) =>
    setPicked(p => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <div className="space-y-4 text-[13px]">
      <p className="text-muted-foreground">
        The assistant reads the chosen sheets together and lists conflicts,
        missing information and erection concerns with sheet and detail
        references. Where only the EOR, architect or GC can answer, it suggests
        an RFI; you choose which become RFI drafts in the log. Nothing is sent.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Filter sheets…"
          className="h-8 w-[200px]"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!shown.length}
          onClick={() =>
            setPicked(p => {
              const n = new Set(p);
              shown.forEach(s => n.add(s.id));
              return n;
            })
          }
        >
          Select shown
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!picked.size}
          onClick={() => setPicked(new Set())}
        >
          Clear
        </Button>
        <span
          className={
            "ml-auto " +
            (over ? "text-[var(--ks-red)]" : "text-muted-foreground")
          }
        >
          {picked.size} of up to {MAX_REVIEW_SHEETS} sheets
        </span>
      </div>
      <div className="max-h-[38vh] overflow-y-auto border border-[var(--ks-rule)]">
        {shown.length ? (
          shown.map(s => (
            <label
              key={s.id}
              className="flex cursor-pointer items-center gap-2 border-b border-[var(--ks-rule)] px-3 py-1.5 last:border-b-0 hover:bg-[var(--ks-paper-2)]"
            >
              <Checkbox
                checked={picked.has(s.id)}
                onCheckedChange={v => toggle(s.id, v === true)}
              />
              <span className="num w-[90px] shrink-0 font-medium">
                {s.sheetNumber}
              </span>
              <span className="truncate">{s.title}</span>
            </label>
          ))
        ) : (
          <div className="p-3 text-muted-foreground">
            No sheets with a drawing file match.
          </div>
        )}
      </div>
      {missing > 0 && (
        <p className="text-[12px] text-muted-foreground">
          {missing} sheet{missing === 1 ? " has" : "s have"} no drawing file and
          cannot be reviewed.
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block space-y-1">
          <span className="label-caps">Drawing stage</span>
          <SimpleSelect
            value={stage}
            onChange={v => setStage((v as ReviewStage) ?? "unknown")}
            options={Object.entries(REVIEW_STAGES).map(([value, label]) => ({
              value,
              label,
            }))}
            size="sm"
          />
        </label>
        <label className="flex items-start gap-2 pt-5">
          <Checkbox
            checked={visual}
            onCheckedChange={v => setVisual(v === true)}
          />
          <span>
            Look at the sheets (linework, drawn dimensions, scanned pages).
            <span className="block text-[12px] text-muted-foreground">
              Off: text layer only, cheaper, misses anything drawn.
            </span>
          </span>
        </label>
      </div>
      <label className="block space-y-1">
        <span className="label-caps">Focus (optional)</span>
        <Textarea
          value={focus}
          onChange={e => setFocus(e.target.value.slice(0, 1000))}
          rows={2}
          placeholder="e.g. Stair 2 elevations vs. architectural, embed plates at Level 3, our scope excludes deck"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={!picked.size || over || start.isPending}
          onClick={() =>
            start.mutate({
              projectId: reg.projectId,
              sheetIds: [...picked],
              stage,
              focus: focus.trim() || null,
              visual,
            })
          }
        >
          <Sparkles className="size-4" />
          {start.isPending
            ? "Starting…"
            : `Review ${picked.size} sheet${picked.size === 1 ? "" : "s"}`}
        </Button>
        <span className="text-[12px] text-muted-foreground">
          Counts toward the assistant&apos;s monthly budget; the cost is shown
          on the review.
        </span>
      </div>
    </div>
  );
}

function ReviewList({
  reviews,
  loading,
  onOpen,
  onNew,
}: {
  reviews: Review[] | undefined;
  loading: boolean;
  onOpen: (id: number) => void;
  onNew: () => void;
}) {
  if (loading) return <Loading />;
  if (!reviews?.length)
    return (
      <EmptyState
        title="No drawing reviews on this job yet"
        action={
          <Button size="sm" onClick={onNew}>
            New review
          </Button>
        }
      />
    );
  return (
    <div className="divide-y divide-[var(--ks-rule)] border border-[var(--ks-rule)] text-[13px]">
      {reviews.map(r => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpen(r.id)}
          className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-[var(--ks-paper-2)]"
        >
          <span className="num font-medium">#{r.id}</span>
          <span className="min-w-0 flex-1 truncate">{r.title}</span>
          {r.status === "running" && <Pill tone="blue">Reviewing…</Pill>}
          {r.status === "failed" && <Pill tone="red">Failed</Pill>}
          {r.counts.critical > 0 && (
            <Pill tone="red">{r.counts.critical} critical</Pill>
          )}
          {r.counts.major > 0 && (
            <Pill tone="orange">{r.counts.major} major</Pill>
          )}
          <Pill tone="gray">{r.counts.total} findings</Pill>
          {r.counts.drafted > 0 && (
            <Pill tone="blue">{r.counts.drafted} RFIs drafted</Pill>
          )}
          <span className="w-full text-[12px] text-muted-foreground">
            {fmtDateTime(r.createdAt)} · {r.userName ?? "—"}
          </span>
        </button>
      ))}
    </div>
  );
}

function ReviewView({
  reg,
  reviewId,
  onOpenSheet,
  onDeleted,
}: {
  reg: Register & { projectId: number };
  reviewId: number;
  onOpenSheet: (sheetId: number) => void;
  onDeleted: () => void;
}) {
  const utils = trpc.useUtils();
  // The review runs on the server after Review is pressed; check every few seconds until it is done or failed.
  const q = trpc.assistant.review.get.useQuery(
    { id: reviewId },
    {
      refetchInterval: query =>
        query.state.data?.status === "running" ? 4000 : false,
    }
  );
  const wasRunning = useRef(false);
  const status = q.data?.status;
  useEffect(() => {
    if (status === "running") wasRunning.current = true;
    else if (wasRunning.current && status) {
      wasRunning.current = false;
      void utils.assistant.review.list.invalidate({ projectId: reg.projectId });
      void utils.assistant.status.invalidate();
      const d = q.data!;
      if (status === "done")
        toast.success(
          `Review done: ${d.counts.total} finding${d.counts.total === 1 ? "" : "s"}, ${d.counts.rfis} with a suggested RFI.`
        );
      else toast.error(d.error ?? "The review failed.", { duration: 9000 });
    }
  }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chosen, setChosen] = useState<Set<number> | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const refresh = (r?: Review) => {
    if (r) utils.assistant.review.get.setData({ id: reviewId }, r);
    void utils.assistant.review.list.invalidate({ projectId: reg.projectId });
  };
  const setFinding = trpc.assistant.review.setFinding.useMutation({
    onSuccess: r => refresh(r),
    onError: e => toast.error(errMsg(e)),
  });
  const draft = trpc.assistant.review.draftRfis.useMutation({
    onSuccess: r => {
      refresh(r.review);
      setChosen(new Set());
      void utils.wf.list.invalidate();
      const skipped = r.skipped.length
        ? ` · ${r.skipped.length} skipped: ${r.skipped
            .slice(0, 2)
            .map(s => `#${s.findingId} ${s.why}`)
            .join("; ")}`
        : "";
      const msg = `${r.created.length} RFI draft${r.created.length === 1 ? "" : "s"} created (${r.created.map(c => c.label).join(", ") || "none"})${skipped}`;
      if (r.skipped.length) toast.warning(msg, { duration: 9000 });
      else toast.success(msg);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.assistant.review.remove.useMutation({
    onSuccess: () => {
      refresh();
      onDeleted();
    },
    onError: e => toast.error(errMsg(e)),
  });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <EmptyState title="Review not found." />;
  const r = q.data;
  if (r.status !== "done")
    return (
      <div className="space-y-3 text-[13px]">
        <div className="text-[15px] font-semibold">
          #{r.id} · {r.title}
        </div>
        <div className="text-[12px] text-muted-foreground">
          {fmtDateTime(r.createdAt)} · {r.userName ?? "—"} ·{" "}
          {REVIEW_STAGES[r.stage] ?? r.stage}
        </div>
        {r.status === "running" ? (
          <p className="border border-[var(--ks-rule)] bg-[var(--ks-paper-2)] px-3 py-2">
            <Sparkles className="mr-1 inline size-4" />
            Reviewing {r.sheets.length} sheet{r.sheets.length === 1 ? "" : "s"}…
            This usually takes 1 to 4 minutes. You can close this panel; the
            review keeps going and shows under Past reviews.
          </p>
        ) : (
          <p className="border border-red-300 bg-red-50 px-3 py-2 text-red-900 dark:bg-red-950 dark:text-red-100">
            {r.error ?? "The review failed."}
          </p>
        )}
        {r.status === "failed" && (
          <Button
            size="sm"
            variant="outline"
            disabled={remove.isPending}
            onClick={() => remove.mutate({ id: r.id })}
          >
            Delete this review
          </Button>
        )}
      </div>
    );
  // Suggested RFIs on critical and major findings start ticked; nothing is created until the button is pressed.
  const selected =
    chosen ??
    new Set(
      r.findings
        .filter(
          f => !draftBlocker(f) && ["critical", "major"].includes(f.severity)
        )
        .map(f => f.id)
    );
  const sheetIdOf = (num: string) =>
    reg.sheets.find(s => sheetKey(s.sheetNumber) === sheetKey(num))?.id;
  const findings = r.findings.filter(
    f => showDismissed || f.status !== "dismissed"
  );
  const dismissed =
    r.findings.length - r.findings.filter(f => f.status !== "dismissed").length;
  const ready = [...selected].filter(id => {
    const f = r.findings.find(x => x.id === id);
    return f && !draftBlocker(f);
  });

  return (
    <div className="space-y-4 text-[13px]">
      <div className="space-y-1">
        <div className="text-[15px] font-semibold">
          #{r.id} · {r.title}
        </div>
        <div className="text-[12px] text-muted-foreground">
          {fmtDateTime(r.createdAt)} · {r.userName ?? "—"} ·{" "}
          {REVIEW_STAGES[r.stage] ?? r.stage} · about ${r.costUsd.toFixed(2)}
        </div>
        {r.focus && (
          <div className="text-[12px]">
            <span className="label-caps">Focus</span> {r.focus}
          </div>
        )}
        {r.summary && <p className="pt-1">{r.summary}</p>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {r.sheets.map(s => (
          <button
            key={s.sheetId}
            type="button"
            title={s.note ?? MODE[s.mode]?.[0]}
            onClick={() => onOpenSheet(s.sheetId)}
          >
            <Pill tone={MODE[s.mode]?.[1] ?? "gray"}>
              {s.sheetNumber}
              {s.revision != null ? ` R${s.revision}` : ""} ·{" "}
              {MODE[s.mode]?.[0] ?? s.mode}
            </Pill>
          </button>
        ))}
      </div>

      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-y border-[var(--ks-rule)] bg-[var(--ks-paper)] py-2">
        <Button
          size="sm"
          disabled={!ready.length || draft.isPending}
          onClick={() => draft.mutate({ reviewId: r.id, findingIds: ready })}
        >
          {draft.isPending
            ? "Creating…"
            : `Create ${ready.length} RFI draft${ready.length === 1 ? "" : "s"}`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void navigator.clipboard
              .writeText(
                `Drawing review #${r.id}: ${r.title}\n${r.summary ?? ""}\n\n${reviewSummaryText(r.findings.filter(f => f.status !== "dismissed"))}`
              )
              .then(
                () => toast.success("Findings copied."),
                () => toast.error("Could not copy.")
              )
          }
        >
          Copy findings
        </Button>
        {dismissed > 0 && (
          <label className="flex items-center gap-1.5 text-[12.5px]">
            <Checkbox
              checked={showDismissed}
              onCheckedChange={v => setShowDismissed(v === true)}
            />
            Show {dismissed} dismissed
          </label>
        )}
        <span className="ml-auto">
          <ConfirmButton
            variant="ghost"
            destructive
            title={`Delete review #${r.id}?`}
            body="The findings are deleted. RFI drafts already created stay in the RFI log."
            confirmLabel="Delete review"
            onConfirm={() => remove.mutate({ id: r.id })}
          >
            Delete
          </ConfirmButton>
        </span>
      </div>
      <p className="text-[12px] text-muted-foreground">
        RFI drafts are created in the RFI log as Draft. Check each against the
        sheets, attach a marked-up excerpt and set the response date before you
        submit. The assistant reads text in rough order and can misread small
        print: treat every finding as a lead to confirm.
      </p>

      {!findings.length ? (
        <EmptyState
          title={
            r.findings.length
              ? "All findings dismissed."
              : "No conflicts found on these sheets."
          }
        />
      ) : (
        findings.map(f => (
          <FindingCard
            key={f.id}
            f={f}
            projectId={reg.projectId}
            checked={selected.has(f.id)}
            onCheck={on =>
              setChosen(() => {
                const n = new Set(selected);
                if (on) n.add(f.id);
                else n.delete(f.id);
                return n;
              })
            }
            sheetIdOf={sheetIdOf}
            onOpenSheet={onOpenSheet}
            busy={setFinding.isPending}
            onDismiss={status =>
              setFinding.mutate({ reviewId: r.id, findingId: f.id, status })
            }
          />
        ))
      )}
    </div>
  );
}

function FindingCard({
  f,
  projectId,
  checked,
  onCheck,
  sheetIdOf,
  onOpenSheet,
  busy,
  onDismiss,
}: {
  f: ReviewFinding;
  projectId: number;
  checked: boolean;
  onCheck: (on: boolean) => void;
  sheetIdOf: (num: string) => number | undefined;
  onOpenSheet: (id: number) => void;
  busy: boolean;
  onDismiss: (status: "open" | "dismissed") => void;
}) {
  const [open, setOpen] = useState(false);
  const blocker = draftBlocker(f);
  return (
    <div
      className={
        "space-y-2 border border-[var(--ks-rule)] p-3 " +
        (f.status === "dismissed" ? "opacity-60" : "")
      }
    >
      <div className="flex items-start gap-2">
        {f.rfi && f.status === "open" ? (
          <Checkbox
            className="mt-0.5"
            checked={checked}
            onCheckedChange={v => onCheck(v === true)}
            aria-label={`Draft an RFI for finding ${f.id}`}
          />
        ) : (
          <span className="w-4" />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="num text-muted-foreground">{f.id}.</span>
            <Pill tone={SEV_TONE[f.severity]}>
              {SEVERITY_LABEL[f.severity]}
            </Pill>
            <Pill tone="gray">{REVIEW_CATEGORIES[f.category]}</Pill>
            {f.confidence !== "high" && (
              <Pill tone="gray">{f.confidence} confidence</Pill>
            )}
            {f.duplicateOf && (
              <Pill tone="blue">Already asked: {f.duplicateOf}</Pill>
            )}
          </div>
          <div className="font-semibold">{f.title}</div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]">
            {f.locations.map((l, i) => {
              const id = sheetIdOf(l.sheet);
              const label = `${l.sheet}${l.where ? ` · ${l.where}` : ""}`;
              return id ? (
                <button
                  key={i}
                  type="button"
                  className="text-[var(--ks-accent)] underline-offset-2 hover:underline"
                  onClick={() => onOpenSheet(id)}
                >
                  {label}
                </button>
              ) : (
                <span key={i}>{label}</span>
              );
            })}
          </div>
          <p className="whitespace-pre-wrap">{f.description}</p>
          {f.evidence && (
            <blockquote className="border-l-2 border-[var(--ks-rule)] pl-2 text-[12.5px] text-muted-foreground">
              {f.evidence}
            </blockquote>
          )}
          {f.recommendation && (
            <p className="text-[12.5px]">
              <span className="label-caps">Next step</span> {f.recommendation}
            </p>
          )}
          {f.rfi && (
            <div className="text-[12.5px]">
              <button
                type="button"
                className="text-[var(--ks-accent)] underline-offset-2 hover:underline"
                onClick={() => setOpen(o => !o)}
              >
                {open ? "Hide" : "Show"} suggested RFI to {f.rfi.toParty}
              </button>
              {open && (
                <dl className="mt-1 grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 border border-[var(--ks-rule)] bg-[var(--ks-paper-2)] p-2">
                  <dt className="label-caps">Subject</dt>
                  <dd>{f.rfi.subject}</dd>
                  <dt className="label-caps">Reference</dt>
                  <dd>{f.rfi.reference}</dd>
                  <dt className="label-caps">Question</dt>
                  <dd className="whitespace-pre-wrap">{f.rfi.question}</dd>
                  {f.rfi.proposedSolution && (
                    <>
                      <dt className="label-caps">Proposed</dt>
                      <dd className="whitespace-pre-wrap">
                        {f.rfi.proposedSolution}
                      </dd>
                    </>
                  )}
                  {f.rfi.impact && (
                    <>
                      <dt className="label-caps">Impact</dt>
                      <dd>{f.rfi.impact}</dd>
                    </>
                  )}
                </dl>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {f.status === "drafted" && f.rfiItemId ? (
            <Link
              href={`/jobs/${projectId}/logs/rfi/${f.rfiItemId}`}
              className="inline-flex items-center gap-1 text-[12.5px] text-[var(--ks-accent)] hover:underline"
            >
              {f.rfiLabel} <ExternalLink className="size-3" />
            </Link>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                onDismiss(f.status === "dismissed" ? "open" : "dismissed")
              }
            >
              {f.status === "dismissed" ? "Restore" : "Dismiss"}
            </Button>
          )}
          {f.status === "open" && !f.rfi && (
            <span className="text-[11.5px] text-muted-foreground">
              {blocker}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
