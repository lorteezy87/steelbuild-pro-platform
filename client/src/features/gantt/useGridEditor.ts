import { useEffect, useReducer, useRef, type RefObject } from "react";
import { trpc } from "@/lib/trpc";
import { errMsg, fmtDate } from "@/lib/format";
import { explainTask } from "@shared/scheduleWhy";
import { getPrefs } from "@/lib/prefs";
import { toast } from "sonner";
import {
  canEditCell,
  cellExpectation,
  cellPatch,
  editorValue,
  gridReducer,
  navigateCell,
  type Cell,
  type CellPatch,
  type EditColumn,
  parseDateEntry,
  type GridState,
  type Navigation,
} from "./editing";
import { placeOf, whyContextOf } from "./why";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type GanttTask,
  type TaskList,
  type TaskRow,
} from "./model";

export function useGridEditor({
  rows,
  columns,
  rights,
  storageKey,
  data,
  refresh,
  scrollRef,
  today,
  jobStart,
  busy,
  onCommitted,
}: {
  rows: TaskRow[];
  columns: EditColumn[];
  rights: { edit: boolean; progress: boolean };
  storageKey: string;
  data: TaskList | undefined;
  refresh: () => Promise<unknown>;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The organization's current day, for the `t`, `tom` and `+3` date shortcuts. */
  today?: string;
  /** The job start: nothing is scheduled before it unless its own date says so. */
  jobStart?: string | null;
  /** True while another schedule change is being saved; a clicked cell opens once it is done. */
  busy: RefObject<boolean>;
  /** Called after a cell is saved, with the row as it was and what was sent: enough to undo it. */
  onCommitted?: (before: GanttTask, patch: Record<string, unknown>) => void;
}) {
  const [state, dispatch] = useReducer(gridReducer, {
    active: null,
    draft: null,
  } as GridState);
  const todayRef = useRef(today);
  todayRef.current = today;
  const update = trpc.tasks.update.useMutation();
  const utils = trpc.useUtils();
  const lock = useRef(false);
  const pendingCell = useRef<Cell | null>(null);
  const selectOnFocus = useRef(true);
  const previousKey = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const inFlight = useRef<Promise<boolean> | null>(null);
  const nextOpen = useRef<{ cell: Cell; text?: string } | null>(null);
  /** Something typed that is not saved. An editor that was only opened can close without a word. */
  const isDirty = (draft: GridState["draft"]) =>
    !!draft &&
    (draft.saving ||
      !!draft.error ||
      draft.text !== editorValue(draft.original, draft.cell.column));
  const dirty = isDirty(state.draft);
  useEffect(() => {
    if (previousKey.current === storageKey) return;
    previousKey.current = storageKey;
    pendingCell.current = null;
    dispatch({ type: "cancel" });
    try {
      const draft = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (draft?.cell && draft?.original && typeof draft.text === "string") {
        dispatch({
          type: "begin",
          cell: draft.cell,
          task: draft.original,
          text: draft.text,
        });
        dispatch({
          type: "failure",
          error: "Recovered unsaved edit. Review, then save or revert.",
        });
      }
    } catch {
      /* storage unavailable */
    }
  }, [storageKey]);
  useEffect(() => {
    try {
      if (state.draft && dirty)
        sessionStorage.setItem(storageKey, JSON.stringify(state.draft));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* blocked storage: the in-memory draft is retained */
    }
  }, [state.draft, storageKey]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function applyPendingFocus() {
    const cell = pendingCell.current;
    if (!cell) return;
    const node = document.querySelector<HTMLElement>(
      `[data-grid-cell="${cell.taskId}:${cell.column}"]`
    );
    if (!node) return; // Virtualized rows are focused after they mount.
    const draft = stateRef.current.draft;
    const editing =
      draft?.cell.taskId === cell.taskId && draft.cell.column === cell.column;
    const target = editing
      ? node.querySelector<HTMLInputElement>("input")
      : node;
    if (!target) return; // Never focus the TD while its editor is mounting.
    target.focus({ preventScroll: true });
    if (editing && target instanceof HTMLInputElement) {
      if (selectOnFocus.current) target.select();
      else target.setSelectionRange(target.value.length, target.value.length);
    }
    pendingCell.current = null; // Later renders must not steal focus from another control.
  }
  useEffect(applyPendingFocus);
  // The cell clicked while another one was being saved opens once that save is through.
  useEffect(() => {
    const next = nextOpen.current;
    if (!next || state.draft || lock.current || busy.current) return;
    nextOpen.current = null;
    const row = rows.find(row => row.task.id === next.cell.taskId);
    if (row) begin(row.task, next.cell.column, next.text);
  });
  function focus(cell: Cell, select = true) {
    pendingCell.current = cell;
    selectOnFocus.current = select;
    const index = rows.findIndex(row => row.task.id === cell.taskId);
    const scroll = scrollRef.current;
    if (scroll && index >= 0) {
      const top = index * ROW_HEIGHT + HEADER_HEIGHT;
      if (top < scroll.scrollTop + HEADER_HEIGHT)
        scroll.scrollTop = top - HEADER_HEIGHT;
      else if (top + ROW_HEIGHT > scroll.scrollTop + scroll.clientHeight)
        scroll.scrollTop = top + ROW_HEIGHT - scroll.clientHeight;
    }
    requestAnimationFrame(applyPendingFocus);
  }
  function activate(cell: Cell) {
    dispatch({ type: "activate", cell });
  }
  function begin(task: GanttTask, column: EditColumn, text?: string) {
    if (isDirty(stateRef.current.draft) || lock.current) return;
    if (stateRef.current.draft) dispatch({ type: "cancel" });
    const row = rows.find(row => row.task.id === task.id);
    if (!row || !canEditCell(column, row.summary, rights)) return;
    const cell = { taskId: task.id, column };
    dispatch({
      type: "begin",
      cell,
      task,
      text: text ?? editorValue(task, column),
    });
    focus(cell, text === undefined);
  }
  /** Open a cell, saving the one that is open first. */
  async function open(task: GanttTask, column: EditColumn, text?: string) {
    const draft = stateRef.current.draft;
    const cell = { taskId: task.id, column };
    if (draft?.cell.taskId === task.id && draft.cell.column === column) return;
    if (!isDirty(draft) && !lock.current && !busy.current) {
      begin(task, column, text);
      return;
    }
    nextOpen.current = { cell, text };
    if (!(await flush())) {
      nextOpen.current = null;
      if (stateRef.current.draft) focus(stateRef.current.draft.cell, false);
    }
  }
  /** Save what is typed, as leaving a cell does. False when it could not be saved and still needs the user. */
  function flush(refocus = false): Promise<boolean> {
    if (inFlight.current) return inFlight.current;
    const draft = stateRef.current.draft;
    if (!draft) return Promise.resolve(true);
    // Already refused once: saving it again unchanged would only repeat the message.
    if (draft.error) return Promise.resolve(false);
    return save("stay", { refocus });
  }
  function navigate(action: Navigation, cell = state.active) {
    if (!cell || state.draft) return;
    const next = navigateCell(cell, action, rows, columns);
    activate(next);
    focus(next);
  }
  function cancel() {
    if (lock.current) return;
    dispatch({ type: "cancel" });
    if (state.active) focus(state.active);
  }
  async function reloadLatest() {
    const draft = stateRef.current.draft;
    if (!draft || lock.current) return;
    lock.current = true;
    dispatch({ type: "saving" });
    try {
      await refresh();
      const latest = await utils.tasks.list.fetch({
        projectId: draft.original.projectId,
      });
      const task = latest.tasks.find(t => t.id === draft.cell.taskId);
      if (!task)
        throw new Error(
          "This task was deleted. Your draft is retained; copy it before reverting."
        );
      dispatch({ type: "rebase", task });
      toast.message(
        "Latest row loaded. Your typed value is kept; retry saves against this version."
      );
    } catch (error) {
      dispatch({ type: "failure", conflict: true, error: errMsg(error) });
    } finally {
      lock.current = false;
    }
  }
  function save(
    action: Navigation = "down",
    options: { overwrite?: boolean; refocus?: boolean } = {}
  ): Promise<boolean> {
    if (inFlight.current) return inFlight.current;
    const run = commit(action, options).finally(() => {
      inFlight.current = null;
    });
    inFlight.current = run;
    return run;
  }
  async function commit(
    action: Navigation,
    { overwrite = false, refocus = true }
  ): Promise<boolean> {
    const draft = stateRef.current.draft;
    if (!draft) return true;
    if (!data || lock.current) return false;
    const done = () => {
      const next = navigateCell(draft.cell, action, rows, columns);
      dispatch({ type: "saved", next });
      if (refocus) focus(next);
    };
    // Nothing typed: nothing to write. Saving the shown start again would pin the task to it.
    if (!isDirty(draft)) {
      done();
      return true;
    }
    lock.current = true;
    dispatch({ type: "saving" });
    let committed = false;
    try {
      // No preflight race: the server checks displayed values under a row lock.
      // Only explicit overwrite rebases scheduling calculations and omits expect.
      const latest = overwrite
        ? await utils.tasks.list.fetch({ projectId: draft.original.projectId })
        : data;
      const task = overwrite
        ? latest.tasks.find(t => t.id === draft.cell.taskId)
        : draft.original;
      if (!task)
        throw new Error(
          "This task was deleted. Your draft is retained; copy it before reverting."
        );
      const summary =
        task.isSummary || latest.tasks.some(t => t.parentId === task.id);
      if (!canEditCell(draft.cell.column, summary, rights))
        throw new Error(
          "This cell is now read-only. Your draft has been kept."
        );
      const patch = cellPatch(
        task,
        draft.cell.column,
        draft.text,
        latest.calendar,
        getPrefs().formats.dateFormat,
        todayRef.current,
        placeOf(latest, task.id, jobStart)
      );
      await update.mutateAsync({
        id: task.id,
        ...patch,
        ...(overwrite
          ? {}
          : {
              expect: cellExpectation(draft.original, draft.cell.column, patch),
            }),
      });
      committed = true;
      onCommitted?.(task, patch as Record<string, unknown>);
      try {
        await refresh();
        const saved = await utils.tasks.list.fetch({
          projectId: task.projectId,
        });
        const result = saved.tasks.find(t => t.id === task.id);
        if (result) report(task, draft, patch, result, saved);
      } catch {
        toast.warning(
          "Saved, but schedule refresh failed. Refresh the page to see dependent dates."
        );
      }
      done();
      return true;
    } catch (error) {
      const conflict =
        (error as { data?: { code?: string } })?.data?.code === "CONFLICT";
      if (!committed)
        dispatch({ type: "failure", conflict, error: errMsg(error) });
      return committed;
    } finally {
      lock.current = false;
    }
  }
  /** Speak up only when the schedule shows something other than what was typed, and say why. */
  function report(
    before: GanttTask,
    draft: NonNullable<GridState["draft"]>,
    patch: CellPatch,
    result: GanttTask,
    saved: TaskList
  ) {
    const column = draft.cell.column;
    if (column === "percentComplete") {
      if (result.percentComplete !== patch.percentComplete)
        toast.message(
          "Saved. Progress was recalculated from the job's tonnage/pieces rules."
        );
      return;
    }
    const wanted = patch.actualStart ?? patch.constraintDate ?? patch.startDate;
    if (column === "startDate" && wanted && result.startDate !== wanted) {
      const why = explainTask(result.id, whyContextOf(saved)).steps[0]?.text;
      toast.warning(
        `"${result.name}" starts ${result.startDate ? fmtDate(result.startDate) : "later"}, not ${fmtDate(wanted)}.`,
        {
          description: why
            ? `${why.charAt(0).toUpperCase()}${why.slice(1)}.`
            : undefined,
          duration: 12000,
          ...(result.schedulingMode === "auto" && !result.actualStart
            ? {
                action: {
                  label: `Pin to ${fmtDate(wanted)}`,
                  onClick: () => void pin(result, wanted),
                },
              }
            : {}),
        }
      );
      return;
    }
    if (result.constraintViolated) {
      toast.warning(
        "Saved. A schedule constraint is violated; review task details."
      );
      return;
    }
    if (column !== "startDate" && column !== "finishDate") return;
    let typed: string;
    try {
      typed = parseDateEntry(draft.text, getPrefs().formats.dateFormat, {
        today: todayRef.current ?? "",
        current: before[column],
        calendar: saved.calendar,
      });
    } catch {
      return; // TBD, or an emptied cell.
    }
    const shown = result[column];
    if (shown && shown !== typed)
      toast.message(
        `${fmtDate(typed)} is not a work day, so "${result.name}" ${column === "startDate" ? "starts" : "finishes"} ${fmtDate(shown)}.`
      );
    else if (column === "startDate" && jobStart && shown && shown < jobStart)
      toast.message(
        `"${result.name}" starts before the job start (${fmtDate(jobStart)}).`
      );
  }
  /** Hold a start on the day asked for, even ahead of its links. The scheduler flags the broken link. */
  async function pin(task: GanttTask, day: string) {
    try {
      const patch = { constraintType: "mso", constraintDate: day };
      await update.mutateAsync({ id: task.id, ...patch });
      onCommitted?.(task, patch);
      await refresh();
    } catch (error) {
      toast.error(errMsg(error));
    }
  }
  return {
    state,
    activate,
    begin,
    open,
    flush,
    dirty,
    navigate,
    cancel,
    save,
    reloadLatest,
    change: (text: string) => dispatch({ type: "type", text }),
    focus,
    pending: update.isPending || !!state.draft?.saving,
  };
}
export type GridEditor = ReturnType<typeof useGridEditor>;
