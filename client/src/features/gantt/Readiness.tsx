import { ConfirmButton } from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errMsg, fmtDate } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  READINESS_KINDS,
  READINESS_KIND_KEYS,
  READINESS_LINKS,
  type KindReadiness,
  type ReadinessKind,
  type ReadinessLink,
  type ReadinessStatus,
} from "@shared/readiness";
import { Link2, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

type TaskList = RouterOutputs["tasks"]["list"];
type Record_ = TaskList["readiness"]["records"][number];
export type TaskGateState = TaskList["readiness"]["byTask"][number];
type LeafTask = { id: number; wbs: string | null; name: string };

const TONE: Record<KindReadiness, string> = {
  // Not tracked: quiet, but still readable (4.5:1). The dashed edge is what sets it apart.
  na: "border-dashed border-[var(--ks-rule)] text-[var(--ks-muted)]",
  ok: "border-emerald-600/50 bg-emerald-600/15 text-emerald-800 dark:text-emerald-300",
  pending:
    "border-amber-500/60 bg-amber-400/20 text-amber-900 dark:text-amber-200",
  risk: "border-[var(--ks-red-strong)] text-[var(--ks-red-strong)]",
  late: "border-[var(--ks-red-strong)] bg-[var(--ks-red-strong)] text-white",
};
const MEANING: Record<KindReadiness, string> = {
  na: "not tracked",
  ok: "done",
  pending: "open, on time for this task",
  risk: "open with no forecast date",
  late: "open and holding this task",
};

/** D · M · F · S for one task: drawings, material, fabrication, site. */
export function ReadinessChips({
  state,
  onOpen,
}: {
  state: TaskGateState | undefined;
  onOpen?: () => void;
}) {
  const label = state
    ? READINESS_KIND_KEYS.map(
        k => `${READINESS_KINDS[k].label}: ${MEANING[state.byKind[k]]}`
      ).join(". ") + (state.blocked ? ". Blocked." : "")
    : "No readiness gates. Click to add one.";
  return (
    <button
      type="button"
      tabIndex={-1}
      data-hint={label}
      aria-label={label}
      className="flex h-10 w-full items-center gap-[3px] px-1"
      onClick={event => {
        event.stopPropagation();
        onOpen?.();
      }}
    >
      {READINESS_KIND_KEYS.map(kind => (
        <span
          key={kind}
          aria-hidden
          className={cn(
            "grid size-[17px] place-items-center rounded-[3px] border text-xs font-semibold leading-none",
            TONE[state?.byKind[kind] ?? "na"]
          )}
        >
          {state?.byKind[kind] === "risk" ? "?" : READINESS_KINDS[kind].short}
        </span>
      ))}
    </button>
  );
}
export function BlockedBadge() {
  return (
    <span
      className="ml-1 inline-flex shrink-0 items-center gap-0.5 rounded-sm bg-[var(--ks-red-strong)] px-1 py-px text-xs font-semibold uppercase tracking-wide text-white"
      data-hint="An open readiness gate is holding this task, or it starts within ten work days with a gate still open."
    >
      <ShieldAlert className="size-2.5" aria-hidden />
      Blocked
    </span>
  );
}

const blank = {
  kind: "material" as ReadinessKind,
  ref: "",
  status: "pending" as ReadinessStatus,
  forecastDate: "",
  actualDate: "",
  linkType: "none" as ReadinessLink,
  linkId: null as number | null,
  notes: "",
};
type Draft = typeof blank & { id: number | null; taskIds: number[] };
const selectClass =
  "h-10 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-[13px]";
const kindOfLink: Record<
  Exclude<ReadinessLink, "none">,
  "log" | "delivery" | "sheet"
> = { log: "log", delivery: "delivery", sheet: "sheet" };

/**
 * Readiness for the job: every record, what it gates, and the form to add or change one.
 * `focusTaskId` opens it on one task: its gates are listed first and a new record is attached to it.
 */
export function ReadinessDialog({
  open,
  onClose,
  projectId,
  data,
  canEdit,
  focusTaskId,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  projectId: number;
  data: TaskList;
  canEdit: boolean;
  focusTaskId: number | null;
  onChanged: () => Promise<unknown>;
}) {
  const leaves: LeafTask[] = useMemo(
    () =>
      data.tasks
        .filter(t => !t.isSummary)
        .map(t => ({ id: t.id, wbs: t.wbs, name: t.name })),
    [data.tasks]
  );
  const taskName = (id: number) => {
    const t = leaves.find(x => x.id === id);
    return t ? `${t.wbs ? t.wbs + " " : ""}${t.name}` : `Task ${id}`;
  };
  const tasksOf = (recordId: number) =>
    Object.entries(data.readiness.byTask)
      .filter(([, s]) => s.recordIds.includes(recordId))
      .map(([id]) => Number(id));
  const focus = focusTaskId
    ? leaves.find(t => t.id === focusTaskId)
    : undefined;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taskSearch, setTaskSearch] = useState("");
  const options = trpc.readiness.linkOptions.useQuery(
    {
      projectId,
      type:
        draft && draft.linkType !== "none"
          ? kindOfLink[draft.linkType]
          : "delivery",
    },
    { enabled: open && !!draft && draft.linkType !== "none" }
  );
  const done = async () => {
    setDraft(null);
    setError(null);
    await onChanged();
  };
  const fail = (e: unknown) => setError(errMsg(e));
  const create = trpc.readiness.create.useMutation({
    onSuccess: done,
    onError: fail,
  });
  const update = trpc.readiness.update.useMutation({ onError: fail });
  const setTasks = trpc.readiness.setRecordTasks.useMutation({ onError: fail });
  const remove = trpc.readiness.remove.useMutation({
    onSuccess: done,
    onError: fail,
  });
  const setGates = trpc.readiness.setTaskGates.useMutation({
    onSuccess: () => onChanged(),
    onError: fail,
  });
  const busy =
    create.isPending ||
    update.isPending ||
    setTasks.isPending ||
    remove.isPending ||
    setGates.isPending;

  const records = data.readiness.records;
  const focusState = focus ? data.readiness.byTask[focus.id] : undefined;
  const sorted = useMemo(() => {
    const mine = new Set(focusState?.recordIds ?? []);
    return [...records].sort(
      (a, b) =>
        Number(mine.has(b.id)) - Number(mine.has(a.id)) ||
        Number(a.status === "complete") - Number(b.status === "complete")
    );
  }, [records, focusState]);

  const edit = (r: Record_) => {
    setError(null);
    setTaskSearch("");
    setDraft({
      id: r.id,
      kind: r.kind,
      ref: r.ref,
      status: r.source === "linked" ? "pending" : r.status,
      forecastDate: r.source === "linked" ? "" : (r.forecastDate ?? ""),
      actualDate: r.actualDate ?? "",
      linkType: r.linkType,
      linkId: r.linkId,
      notes: r.notes ?? "",
      taskIds: tasksOf(r.id),
    });
  };
  const add = () => {
    setError(null);
    setTaskSearch("");
    setDraft({ ...blank, id: null, taskIds: focus ? [focus.id] : [] });
  };
  async function save() {
    if (!draft) return;
    setError(null);
    const body = {
      kind: draft.kind,
      ref: draft.ref.trim(),
      status: draft.status,
      forecastDate: draft.forecastDate || null,
      actualDate: draft.status === "complete" ? draft.actualDate || null : null,
      linkType: draft.linkType,
      linkId: draft.linkType === "none" ? null : draft.linkId,
      notes: draft.notes.trim() || null,
    };
    if (!body.ref) {
      setError("Give it a short name, such as Stair 2 shop drawings.");
      return;
    }
    if (draft.id == null) {
      create.mutate({ projectId, ...body, taskIds: draft.taskIds });
      return;
    }
    try {
      await update.mutateAsync({ id: draft.id, ...body });
      const before = tasksOf(draft.id).sort().join(),
        after = [...draft.taskIds].sort().join();
      if (before !== after)
        await setTasks.mutateAsync({ id: draft.id, taskIds: draft.taskIds });
      await done();
    } catch {
      /* shown by onError */
    }
  }
  const toggleFocusGate = (recordId: number, on: boolean) => {
    if (!focus) return;
    const current = focusState?.recordIds ?? [];
    setGates.mutate({
      taskId: focus.id,
      recordIds: on
        ? [...current, recordId]
        : current.filter(id => id !== recordId),
    });
  };
  const shownTasks = leaves.filter(
    t =>
      !taskSearch.trim() ||
      `${t.wbs ?? ""} ${t.name}`
        .toLowerCase()
        .includes(taskSearch.trim().toLowerCase())
  );
  const linked = draft && draft.linkType !== "none";
  const states = draft
    ? READINESS_KINDS[draft.kind].states
    : READINESS_KINDS.material.states;

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && !busy) {
          setDraft(null);
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {focus ? `Readiness · ${taskName(focus.id)}` : "Readiness"}
          </DialogTitle>
          <DialogDescription>
            What has to be true before work can start: approved drawings,
            material on site, fabrication done, the site ready. An open record
            holds the tasks it gates until the work day after its forecast date.
            A record with no date cannot be placed and shows as a risk.
          </DialogDescription>
        </DialogHeader>

        {!draft && (
          <div className="space-y-3">
            {canEdit && (
              <Button size="sm" onClick={add}>
                <Plus className="size-4" />
                {focus ? "New record for this task" : "New record"}
              </Button>
            )}
            {error && (
              <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
                {error}
              </p>
            )}
            {records.length === 0 ? (
              <p className="rounded-md border border-dashed border-[var(--ks-rule)] p-4 text-[13px] text-muted-foreground">
                No readiness records yet. Add one for anything a task is waiting
                on, for example "Stair 2 shop drawings approved" or "Load 004 on
                site", then tick the tasks it holds.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--ks-rule)] rounded-md border border-[var(--ks-rule)]">
                {sorted.map(r => {
                  const gated = tasksOf(r.id);
                  const onFocus = !!focus && gated.includes(focus.id);
                  const kind = READINESS_KINDS[r.kind];
                  return (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]"
                    >
                      {focus && (
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={`${r.ref} gates this task`}
                          checked={onFocus}
                          disabled={!canEdit || busy}
                          onChange={e =>
                            toggleFocusGate(r.id, e.target.checked)
                          }
                        />
                      )}
                      <span
                        className={cn(
                          "mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[3px] border text-xs font-semibold",
                          r.status === "complete"
                            ? TONE.ok
                            : r.forecastDate
                              ? TONE.pending
                              : TONE.risk
                        )}
                        data-hint={kind.label}
                      >
                        {kind.short}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--ks-ink)]">
                          {r.ref}
                        </div>
                        <div className="text-[12px] text-muted-foreground">
                          {kind.label} · {kind.states[r.status]}
                          {r.status === "complete"
                            ? r.actualDate
                              ? ` ${fmtDate(r.actualDate, { year: true })}`
                              : ""
                            : r.forecastDate
                              ? ` · forecast ${fmtDate(r.forecastDate, { year: true })}`
                              : " · no forecast date"}
                          {r.source === "linked" && (
                            <span className="ml-1 inline-flex items-center gap-0.5">
                              <Link2 className="size-3" aria-hidden />
                              follows {r.linkLabel}
                            </span>
                          )}
                          {r.linkMissing && (
                            <span className="ml-1 text-[var(--ks-red-strong)]">
                              linked record was deleted
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[12px] text-muted-foreground">
                          {gated.length
                            ? `Gates: ${gated.slice(0, 4).map(taskName).join("; ")}${gated.length > 4 ? ` and ${gated.length - 4} more` : ""}`
                            : "Gates no tasks yet"}
                        </div>
                      </div>
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => edit(r)}
                        >
                          Edit
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {draft && (
          <form
            className="space-y-3 text-[13px]"
            onSubmit={event => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="font-medium">What kind</span>
                <select
                  aria-label="Kind"
                  className={cn(selectClass, "mt-1")}
                  value={draft.kind}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      kind: e.target.value as ReadinessKind,
                    })
                  }
                >
                  {READINESS_KIND_KEYS.map(k => (
                    <option key={k} value={k}>
                      {READINESS_KINDS[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="font-medium">Name</span>
                <Input
                  aria-label="Name"
                  className="mt-1 h-10"
                  maxLength={200}
                  placeholder="e.g. Stair 2 shop drawings"
                  value={draft.ref}
                  onChange={e => setDraft({ ...draft, ref: e.target.value })}
                  autoFocus
                />
              </label>
              <label className="block">
                <span className="font-medium">Follows an app record</span>
                <select
                  aria-label="Link type"
                  className={cn(selectClass, "mt-1")}
                  value={draft.linkType}
                  onChange={e =>
                    setDraft({
                      ...draft,
                      linkType: e.target.value as ReadinessLink,
                      linkId: null,
                    })
                  }
                >
                  {(Object.keys(READINESS_LINKS) as ReadinessLink[]).map(k => (
                    <option key={k} value={k}>
                      {READINESS_LINKS[k]}
                    </option>
                  ))}
                </select>
              </label>
              {linked ? (
                <label className="block">
                  <span className="font-medium">Which one</span>
                  <select
                    aria-label="Linked record"
                    className={cn(selectClass, "mt-1")}
                    value={draft.linkId ?? ""}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        linkId: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  >
                    <option value="">
                      {options.isLoading
                        ? "Loading…"
                        : options.data?.length
                          ? "Choose…"
                          : "Nothing to link on this job"}
                    </option>
                    {options.data?.map(o => (
                      <option key={o.id} value={o.id}>
                        {o.label}
                        {o.date ? ` (${fmtDate(o.date)})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="block">
                  <span className="font-medium">Status</span>
                  <select
                    aria-label="Status"
                    className={cn(selectClass, "mt-1")}
                    value={draft.status}
                    onChange={e =>
                      setDraft({
                        ...draft,
                        status: e.target.value as ReadinessStatus,
                      })
                    }
                  >
                    {(["open", "pending", "complete"] as const).map(s => (
                      <option key={s} value={s}>
                        {states[s]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(linked || draft.status !== "complete") && (
                <label className="block">
                  <span className="font-medium">
                    Forecast date
                    {linked ? " (used if the linked record has none)" : ""}
                  </span>
                  <Input
                    aria-label="Forecast date"
                    type="date"
                    className="mt-1 h-10"
                    value={draft.forecastDate}
                    onChange={e =>
                      setDraft({ ...draft, forecastDate: e.target.value })
                    }
                  />
                </label>
              )}
              {!linked && draft.status === "complete" && (
                <label className="block">
                  <span className="font-medium">
                    Date completed (blank = today)
                  </span>
                  <Input
                    aria-label="Date completed"
                    type="date"
                    className="mt-1 h-10"
                    value={draft.actualDate}
                    onChange={e =>
                      setDraft({ ...draft, actualDate: e.target.value })
                    }
                  />
                </label>
              )}
            </div>
            {linked && (
              <p className="text-[12px] text-muted-foreground">
                Status and dates come from the linked record: a delivery counts
                when it is marked Received, a log item when it is closed, a
                drawing sheet when it is Released.
              </p>
            )}
            <label className="block">
              <span className="font-medium">Notes</span>
              <Input
                aria-label="Notes"
                className="mt-1 h-10"
                maxLength={1000}
                value={draft.notes}
                onChange={e => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            <fieldset className="rounded-md border border-[var(--ks-rule)] p-3">
              <legend className="px-1 font-medium">
                Tasks this holds ({draft.taskIds.length})
              </legend>
              <Input
                aria-label="Find a task"
                className="mb-2 h-9"
                placeholder="Find a task…"
                value={taskSearch}
                onChange={e => setTaskSearch(e.target.value)}
              />
              <div className="max-h-44 space-y-0.5 overflow-y-auto">
                {shownTasks.length === 0 && (
                  <p className="text-[12px] text-muted-foreground">
                    No tasks match.
                  </p>
                )}
                {shownTasks.map(t => (
                  <label
                    key={t.id}
                    className="flex items-center gap-2 rounded px-1 py-1 hover:bg-[var(--ks-surface)]"
                  >
                    <input
                      type="checkbox"
                      checked={draft.taskIds.includes(t.id)}
                      onChange={e =>
                        setDraft({
                          ...draft,
                          taskIds: e.target.checked
                            ? [...draft.taskIds, t.id]
                            : draft.taskIds.filter(id => id !== t.id),
                        })
                      }
                    />
                    <span className="num w-12 shrink-0 text-muted-foreground">
                      {t.wbs}
                    </span>
                    <span className="min-w-0 truncate">{t.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : draft.id == null ? "Add record" : "Save"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  setError(null);
                }}
              >
                Cancel
              </Button>
              {draft.id != null && (
                <span className="ml-auto">
                  <ConfirmButton
                    title="Delete this readiness record?"
                    body="The tasks it gates are released and the schedule is recalculated."
                    confirmLabel="Delete"
                    destructive
                    disabled={busy}
                    onConfirm={() => remove.mutate({ id: draft.id! })}
                  >
                    <Trash2 className="size-3.5" /> Delete
                  </ConfirmButton>
                </span>
              )}
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
