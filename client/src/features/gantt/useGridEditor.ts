import { useEffect, useReducer, useRef, type RefObject } from "react";
import { trpc } from "@/lib/trpc";
import { errMsg } from "@/lib/format";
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
  type EditColumn,
  type GridState,
  type Navigation,
} from "./editing";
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
      if (state.draft)
        sessionStorage.setItem(storageKey, JSON.stringify(state.draft));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* blocked storage: the in-memory draft is retained */
    }
  }, [state.draft, storageKey]);
  useEffect(() => {
    if (!state.draft) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [!!state.draft]);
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
    if (stateRef.current.draft || lock.current) return;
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
  async function save(action: Navigation = "down", overwrite = false) {
    const draft = stateRef.current.draft;
    if (!draft || !data || lock.current) return;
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
        todayRef.current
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
      onCommitted?.(draft.original, patch as Record<string, unknown>);
      try {
        await refresh();
        const saved = await utils.tasks.list.fetch({
          projectId: task.projectId,
        });
        const result = saved.tasks.find(t => t.id === task.id);
        if (result?.constraintViolated)
          toast.warning(
            "Saved. A schedule constraint is violated; review task details."
          );
        else if (
          result &&
          draft.cell.column !== "name" &&
          draft.cell.column !== "percentComplete"
        )
          toast.message(
            "Saved and recalculated on the job calendar. Dependencies, constraints and actual dates still govern."
          );
        else if (
          result &&
          draft.cell.column === "percentComplete" &&
          result.percentComplete !== patch.percentComplete
        )
          toast.message(
            "Saved. Progress was recalculated from the job's tonnage/pieces rules."
          );
      } catch {
        toast.warning(
          "Saved, but schedule refresh failed. Refresh the page to see dependent dates."
        );
      }
      const next = navigateCell(draft.cell, action, rows, columns);
      dispatch({ type: "saved", next });
      focus(next);
    } catch (error) {
      const conflict =
        (error as { data?: { code?: string } })?.data?.code === "CONFLICT";
      if (!committed)
        dispatch({ type: "failure", conflict, error: errMsg(error) });
    } finally {
      lock.current = false;
    }
  }
  return {
    state,
    activate,
    begin,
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
