import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  formatPredecessors,
  parsePredecessors,
  steelPackage,
  type PredLink,
} from "@shared/predecessors";
import { READINESS_KINDS, READINESS_KIND_KEYS } from "@shared/readiness";
import { buildMsProjectXml } from "@shared/msProjectExport";
import { buildP6Xer, xerBytes } from "@shared/p6XerExport";
import { buildPlannerXml } from "@shared/plannerExport";
import {
  parseMsProject,
  toCsv,
  type ScheduleImport,
} from "@shared/scheduleExchange";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { GanttTask, TaskList } from "./model";
import type { SchedulePdfOptions } from "./pdfExport";

/* ---------- undo / redo ---------- */
export type UndoEntry = {
  label: string;
  undo: () => Promise<unknown>;
  /** Absent when the step cannot be replayed (a deleted task cannot come back with the same id). */ redo?: () => Promise<unknown>;
};
/**
 * Undo for the edits made on this screen in this visit: grid cells, quick-added tasks, predecessors, an inserted package.
 * Each step is undone by a normal server change, so the schedule is recalculated and everyone else sees it.
 */
export function useUndoStack(
  refresh: () => Promise<unknown>,
  resetKey: unknown
) {
  const [stack, setStack] = useState<{
    past: UndoEntry[];
    future: UndoEntry[];
  }>({ past: [], future: [] });
  const [busy, setBusy] = useState(false);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  useEffect(() => setStack({ past: [], future: [] }), [resetKey]);
  const push = useCallback(
    (entry: UndoEntry) =>
      setStack(s => ({ past: [...s.past, entry].slice(-50), future: [] })),
    []
  );
  const run = useCallback(
    async (direction: "undo" | "redo") => {
      const s = stackRef.current;
      const entry =
        direction === "undo"
          ? s.past[s.past.length - 1]
          : s.future[s.future.length - 1];
      if (!entry || busy) return;
      setBusy(true);
      try {
        await (direction === "undo" ? entry.undo() : entry.redo!());
        setStack(
          direction === "undo"
            ? {
                past: s.past.slice(0, -1),
                future: entry.redo ? [...s.future, entry] : [],
              }
            : { past: [...s.past, entry], future: s.future.slice(0, -1) }
        );
        await refresh();
        toast.message(
          `${direction === "undo" ? "Undid" : "Redid"}: ${entry.label}`
        );
      } catch (error) {
        // The row may have been changed or deleted by someone else since: drop the step instead of leaving a dead button.
        setStack(
          direction === "undo"
            ? { past: s.past.slice(0, -1), future: [] }
            : { past: s.past, future: s.future.slice(0, -1) }
        );
        toast.error(
          `Could not ${direction} "${entry.label}": ${errMsg(error)}`
        );
        await refresh().catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [busy, refresh]
  );
  // Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y, except while typing in a field (the browser's own undo applies there).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]"))
        return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        void run("undo");
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        void run("redo");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run]);
  return {
    push,
    undo: () => run("undo"),
    redo: () => run("redo"),
    busy,
    next: stack.past[stack.past.length - 1]?.label ?? null,
    nextRedo: stack.future[stack.future.length - 1]?.label ?? null,
  };
}

/* ---------- predecessors column ---------- */
export function predecessorText(task: GanttTask, data: TaskList) {
  const wbsOf = new Map(data.tasks.map(t => [t.id, t.wbs]));
  return formatPredecessors(
    data.dependencies.filter(d => d.successorId === task.id),
    id => wbsOf.get(id)
  );
}
/** A task's predecessors as text ("1.2, 3.1SS+2"). Click to type them. */
export function PredCell({
  task,
  data,
  editable,
  onSaved,
}: {
  task: GanttTask;
  data: TaskList;
  editable: boolean;
  onSaved: (entry: UndoEntry) => Promise<unknown>;
}) {
  const current = predecessorText(task, data);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(current.text);
  const [errors, setErrors] = useState<string[]>([]);
  const save = trpc.tasks.setPredecessors.useMutation();
  const label = current.text || (current.external ? "" : "—");
  const shown = `${label}${current.external ? `${label ? ", " : ""}+${current.external} other job` : ""}`;
  if (!editable)
    return (
      <span className="num block truncate px-1 text-[12px]" data-hint={shown}>
        {shown}
      </span>
    );
  async function commit() {
    const byWbs = new Map(
      data.tasks.filter(t => t.wbs).map(t => [t.wbs!, t.id])
    );
    const parsed = parsePredecessors(
      text,
      wbs => byWbs.get(wbs),
      task.id,
      id => !!data.tasks.find(t => t.id === id)?.isSummary
    );
    if (parsed.errors.length) {
      setErrors(parsed.errors);
      return;
    }
    try {
      const { previous } = await save.mutateAsync({
        taskId: task.id,
        preds: parsed.preds,
      });
      const before = previous as PredLink[],
        after = parsed.preds;
      setOpen(false);
      await onSaved({
        label: `predecessors of ${task.name}`,
        undo: () => save.mutateAsync({ taskId: task.id, preds: before }),
        redo: () => save.mutateAsync({ taskId: task.id, preds: after }),
      });
    } catch (error) {
      setErrors([errMsg(error)]);
    }
  }
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (next) {
          setText(current.text);
          setErrors([]);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Predecessors of ${task.name}: ${shown || "none"}. Click to edit.`}
          data-hint={shown || "No predecessors. Click to add."}
          className="num block h-10 w-full truncate px-1 text-left text-[12px] hover:bg-[var(--ks-surface)]"
          onClick={event => event.stopPropagation()}
        >
          {shown}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 space-y-2 text-[13px]"
        onClick={event => event.stopPropagation()}
      >
        <form
          onSubmit={event => {
            event.preventDefault();
            void commit();
          }}
          className="space-y-2"
        >
          <label className="block font-medium" htmlFor={`pred-${task.id}`}>
            Predecessors of {task.wbs} {task.name}
          </label>
          <Input
            id={`pred-${task.id}`}
            autoFocus
            className="h-10 font-mono"
            placeholder="e.g. 1.2, 3.1SS+2"
            value={text}
            aria-invalid={errors.length > 0}
            onChange={event => {
              setText(event.target.value);
              if (errors.length) setErrors([]);
            }}
            onKeyDown={event => event.stopPropagation()}
          />
          <p className="text-xs leading-snug text-muted-foreground">
            WBS numbers separated by commas. Add SS, FF or SF for the link type
            (FS if left out) and +2 or -1 for lag in work days. Empty removes
            all links.
            {current.external
              ? ` ${current.external} link${current.external === 1 ? "" : "s"} from other jobs ${current.external === 1 ? "is" : "are"} kept as ${current.external === 1 ? "it is" : "they are"}.`
              : ""}
          </p>
          {errors.map(e => (
            <p
              key={e}
              role="alert"
              className="text-xs text-[var(--ks-red-strong)]"
            >
              {e}
            </p>
          ))}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/* ---------- steel package ---------- */
export function PackageDialog({
  open,
  onClose,
  projectId,
  onInserted,
}: {
  open: boolean;
  onClose: () => void;
  projectId: number;
  onInserted: (entry: UndoEntry) => Promise<unknown>;
}) {
  const [seq, setSeq] = useState("Seq 1");
  const [area, setArea] = useState("");
  const [joists, setJoists] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const insert = trpc.tasks.insertPackage.useMutation();
  const removeTask = trpc.tasks.delete.useMutation();
  const removeRecord = trpc.readiness.remove.useMutation();
  const preview = steelPackage({ seq, area, joists });
  async function submit() {
    setError(null);
    if (!seq.trim()) {
      setError("Give the sequence a name, such as Seq 3.");
      return;
    }
    try {
      const made = await insert.mutateAsync({
        projectId,
        seq: seq.trim(),
        area: area.trim() || undefined,
        joists,
      });
      onClose();
      await onInserted({
        label: `steel package ${preview.summary}`,
        undo: async () => {
          await removeTask.mutateAsync({ id: made.summaryId });
          await removeRecord
            .mutateAsync({ id: made.recordId })
            .catch(() => undefined);
        },
      });
    } catch (e) {
      setError(errMsg(e));
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && !insert.isPending) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Insert a steel package</DialogTitle>
          <DialogDescription>
            Adds one erection sequence at the end of the schedule: detailing,
            approval, release, material, fabrication, delivery, erection,
            bolt-up and punch, already linked. Durations are starting points;
            edit them after. A "site ready" record is added and holds Erection
            until you date or complete it.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3 text-[13px]"
          onSubmit={event => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-medium">Sequence</span>
              <Input
                aria-label="Sequence"
                className="mt-1 h-10"
                maxLength={60}
                value={seq}
                onChange={e => setSeq(e.target.value)}
                autoFocus
              />
            </label>
            <label className="block">
              <span className="font-medium">Area (optional)</span>
              <Input
                aria-label="Area"
                className="mt-1 h-10"
                maxLength={80}
                placeholder="e.g. Stair 2, Building B"
                value={area}
                onChange={e => setArea(e.target.value)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={joists}
              onChange={e => setJoists(e.target.checked)}
            />
            Include joists and metal deck (vendor submittal, fabrication,
            delivery, set joists, deck)
          </label>
          <div className="rounded-md border border-[var(--ks-rule)] p-3">
            <div className="mb-1 font-medium">
              {preview.summary} · {preview.tasks.length} tasks
            </div>
            <ol className="max-h-40 list-decimal space-y-0.5 overflow-y-auto pl-5 text-[12px] text-muted-foreground">
              {preview.tasks.map(t => (
                <li key={t.key}>
                  {t.name}
                  {t.kind === "milestone"
                    ? " (milestone)"
                    : ` · ${t.durationDays}d`}
                </li>
              ))}
            </ol>
          </div>
          {error && (
            <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={insert.isPending}>
              {insert.isPending ? "Inserting…" : "Insert package"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={insert.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------- import / export ---------- */
function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const fileSafe = (name: string) =>
  name.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "schedule";
/** The schedule as rows for a spreadsheet: what the grid shows, plus float, critical, driver and readiness. */
export function scheduleCsv(data: TaskList): string {
  const rows: unknown[][] = [
    [
      "WBS",
      "Task",
      "Kind",
      "Summary",
      "Days",
      "Start",
      "Finish",
      "% complete",
      "Predecessors",
      "Total float (days)",
      "Critical",
      "Start set by",
      "Readiness open",
      "Blocked",
      ...READINESS_KIND_KEYS.map(k => READINESS_KINDS[k].label),
    ],
  ];
  for (const t of data.tasks) {
    const gate = data.readiness.byTask[t.id];
    rows.push([
      t.wbs ?? "",
      t.name,
      t.kind,
      t.isSummary ? "yes" : "",
      t.durationDays,
      t.startDate ?? (t.driver === "tbd" ? "TBD" : ""),
      t.finishDate ?? (t.driver === "tbd" ? "TBD" : ""),
      Math.round(t.percentComplete),
      t.isSummary ? "" : predecessorText(t, data).text,
      t.totalFloat ?? "",
      t.isCritical ? "yes" : "",
      t.driver?.split(":")[0] ?? "",
      gate?.open ?? "",
      gate?.blocked ? "yes" : "",
      ...READINESS_KIND_KEYS.map(k => (gate ? gate.byKind[k] : "")),
    ]);
  }
  return toCsv(rows);
}
export function exportSchedule(
  kind: "csv" | "json" | "msproject" | "p6" | "planner",
  data: TaskList,
  jobName: string,
  /** Name of an assignment's person, crew role, equipment or company; MS Project lists them as resources. */
  resourceName?: (a: GanttTask["assignments"][number]) => string,
  /** Job number, used as the P6 project ID. */
  projectCode?: string
) {
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const exportInput = () => ({
    title: jobName,
    tasks: data.tasks,
    dependencies: data.dependencies,
    assignments: resourceName
      ? data.tasks.flatMap(t =>
          t.assignments.map(a => ({
            taskId: t.id,
            resource: resourceName(a),
            allocationPct: a.allocationPct,
          }))
        )
      : [],
    baseline: data.baseline,
    calendar: data.calendar,
    today: stamp,
    createdAt: now.toISOString(),
  });
  if (kind === "p6")
    download(
      `${fileSafe(jobName)}_schedule_${stamp}.xer`,
      xerBytes(
        buildP6Xer({ ...exportInput(), projectId: projectCode })
      ) as BlobPart,
      "application/octet-stream"
    );
  else if (kind === "planner")
    // LibrePlan only accepts names ending in .planner, and names the imported project after the file.
    download(
      `${fileSafe(jobName)}_schedule_${stamp}.planner`,
      buildPlannerXml(exportInput()),
      "application/xml;charset=utf-8"
    );
  else if (kind === "msproject")
    download(
      `${fileSafe(jobName)}_schedule_${stamp}.xml`,
      buildMsProjectXml(exportInput()),
      "application/xml;charset=utf-8"
    );
  else if (kind === "csv")
    download(
      `${fileSafe(jobName)}_schedule_${stamp}.csv`,
      "\ufeff" + scheduleCsv(data),
      "text/csv;charset=utf-8"
    );
  else
    download(
      `${fileSafe(jobName)}_schedule_${stamp}.json`,
      JSON.stringify(
        {
          exported: new Date().toISOString(),
          job: jobName,
          tasks: data.tasks.map(
            ({ customFields: _c, assignments: _a, ...t }) => t
          ),
          dependencies: data.dependencies,
          readiness: data.readiness.records,
          gates: Object.fromEntries(
            Object.entries(data.readiness.byTask).map(([id, s]) => [
              id,
              s.recordIds,
            ])
          ),
          calendar: data.calendar,
        },
        null,
        2
      ),
      "application/json"
    );
}

/**
 * The schedule as a PDF, as it stands on screen: the same rows (filters, search and collapsed groups
 * apply), baseline and critical marking when they are switched on. The PDF library loads on first use.
 */
export async function exportSchedulePdf(
  options: Omit<SchedulePdfOptions, "printedAt">
) {
  const { buildSchedulePdf } = await import("./pdfExport");
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const bytes = await buildSchedulePdf({
    ...options,
    printedAt: now.toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }),
  });
  download(
    `${fileSafe(options.job)}_schedule_${stamp}.pdf`,
    bytes as BlobPart,
    "application/pdf"
  );
}

/** Import an MS Project XML file: read it here, show what was found and what will be left out, then send it. */
export function ImportDialog({
  open,
  onClose,
  projectId,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  projectId: number;
  onImported: (entry: UndoEntry) => Promise<unknown>;
}) {
  const [parsed, setParsed] = useState<ScheduleImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = trpc.tasks.importSchedule.useMutation();
  const removeTask = trpc.tasks.delete.useMutation();
  async function pick(file: File | undefined) {
    setParsed(null);
    setError(null);
    if (!file) return;
    if (file.size > 30 * 1024 * 1024) {
      setError("That file is over 30 MB. Export a smaller schedule.");
      return;
    }
    try {
      const got = parseMsProject(await file.text(), file.name);
      if (got.tasks.length > 2000)
        throw new Error(
          `The file has ${got.tasks.length.toLocaleString()} tasks; the limit is 2,000 per import.`
        );
      setParsed(got);
    } catch (e) {
      setError(errMsg(e));
    }
  }
  async function submit() {
    if (!parsed) return;
    setError(null);
    try {
      const made = await send.mutateAsync({
        projectId,
        name: parsed.name,
        tasks: parsed.tasks,
        links: parsed.links,
      });
      setParsed(null);
      onClose();
      await onImported({
        label: `import of ${parsed.name}`,
        undo: () => removeTask.mutateAsync({ id: made.summaryId }),
      });
    } catch (e) {
      setError(errMsg(e));
    }
  }
  const milestones =
    parsed?.tasks.filter(t => t.kind === "milestone").length ?? 0;
  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && !send.isPending) {
          setParsed(null);
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import from MS Project</DialogTitle>
          <DialogDescription>
            In MS Project choose File, Save As, then XML Format (*.xml), and
            pick that file here. The tasks are added under one new summary row
            at the end of this job's schedule; nothing already here is changed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-[13px]">
          <input
            type="file"
            accept=".xml,text/xml,application/xml"
            aria-label="MS Project XML file"
            className="block w-full text-[13px]"
            onChange={event => void pick(event.target.files?.[0])}
          />
          {parsed && (
            <div className="rounded-md border border-[var(--ks-rule)] p-3">
              <div className="font-medium">{parsed.name}</div>
              <div className="text-muted-foreground">
                {parsed.tasks.length.toLocaleString()} tasks ({milestones}{" "}
                milestone{milestones === 1 ? "" : "s"}) ·{" "}
                {parsed.links.length.toLocaleString()} links
              </div>
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[12px] text-muted-foreground">
                {parsed.notes.map(n => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              disabled={!parsed || send.isPending}
              onClick={() => void submit()}
            >
              {send.isPending
                ? "Importing…"
                : parsed
                  ? `Import ${parsed.tasks.length.toLocaleString()} tasks`
                  : "Import"}
            </Button>
            <Button
              variant="outline"
              disabled={send.isPending}
              onClick={onClose}
            >
              Cancel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
