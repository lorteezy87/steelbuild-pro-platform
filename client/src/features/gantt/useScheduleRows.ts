import type { TaskRow } from "@/features/gantt/model";
import {
  isTbd,
  parseQuickTasks,
  rowMoveTarget,
  type ScheduleFilter,
} from "@/features/gantt/editing";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import { type RowAction } from "@/features/gantt/RowControls";
import { useTaskOps } from "@/features/tasks/useTaskOps";
import {
  explainTask,
  scheduleImpact,
  type WhyContext,
} from "@shared/scheduleWhy";
import { useUndoStack } from "@/features/gantt/ScheduleTools";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  workDayDelta,
  type GanttTask,
} from "@/features/gantt/model";
import { errMsg, fmtDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { usePrefs } from "@/lib/prefs";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useJob, useJobInvalidate } from "../../pages/job/JobContext";
import { useScheduleQuery } from "./useScheduleQuery";

export function useScheduleRows({
  allTasks,
  bulkDelete,
  busy,
  createTask,
  deleteTask,
  editable,
  editor,
  filtered,
  history,
  invalidate,
  job,
  newTaskId,
  openTask,
  ops,
  prefs,
  progressable,
  projectId,
  query,
  quickAnchor,
  quickBusy,
  quickRef,
  removeTask,
  rowLock,
  rows,
  scrollRef,
  selected,
  setBulkBusy,
  setBulkDelete,
  setBulkDialog,
  setCollapsed,
  setConfirmSubtask,
  setDeleteTask,
  setDialogIds,
  setFilter,
  setNewTaskId,
  setQuick,
  setQuickBusy,
  setQuickError,
  setQuickNote,
  setRowError,
  setSearch,
  setSelected,
  setTaskId,
  summaryIds,
  taskId,
  today,
  undoDelete,
  undoUpdate,
  updateCell,
}: {
  allTasks: GanttTask[] | undefined;
  bulkDelete: GanttTask[] | null;
  busy: boolean;
  createTask: ReturnType<typeof trpc.tasks.create.useMutation>;
  deleteTask: GanttTask | null;
  editable: boolean;
  editor: ReturnType<typeof useGridEditor>;
  filtered: boolean;
  history: ReturnType<typeof useUndoStack>;
  invalidate: ReturnType<typeof useJobInvalidate>;
  job: ReturnType<typeof useJob>["data"];
  newTaskId: number | null;
  openTask: (id: number) => void;
  ops: ReturnType<typeof useTaskOps>;
  prefs: ReturnType<typeof usePrefs>["prefs"];
  progressable: boolean;
  projectId: number;
  query: ReturnType<typeof useScheduleQuery>;
  quickAnchor: React.RefObject<{ id: number; parentId: number | null } | null>;
  quickBusy: boolean;
  quickRef: React.RefObject<HTMLInputElement | null>;
  removeTask: ReturnType<typeof trpc.tasks.delete.useMutation>;
  rowLock: React.RefObject<boolean>;
  rows: TaskRow[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  selected: Set<number>;
  setBulkBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setBulkDelete: import("react").Dispatch<
    import("react").SetStateAction<GanttTask[] | null>
  >;
  setBulkDialog: import("react").Dispatch<
    import("react").SetStateAction<"move" | "shift" | null>
  >;
  setCollapsed: import("react").Dispatch<
    import("react").SetStateAction<Set<number>>
  >;
  setConfirmSubtask: import("react").Dispatch<
    import("react").SetStateAction<GanttTask | null>
  >;
  setDeleteTask: import("react").Dispatch<
    import("react").SetStateAction<GanttTask | null>
  >;
  setDialogIds: import("react").Dispatch<
    import("react").SetStateAction<number[]>
  >;
  setFilter: import("react").Dispatch<
    import("react").SetStateAction<ScheduleFilter>
  >;
  setNewTaskId: import("react").Dispatch<
    import("react").SetStateAction<number | null>
  >;
  setQuick: React.Dispatch<React.SetStateAction<string>>;
  setQuickBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setQuickError: import("react").Dispatch<
    import("react").SetStateAction<string | null>
  >;
  setQuickNote: import("react").Dispatch<
    import("react").SetStateAction<string | null>
  >;
  setRowError: import("react").Dispatch<
    import("react").SetStateAction<string | null>
  >;
  setSearch: React.Dispatch<React.SetStateAction<string>>;
  setSelected: import("react").Dispatch<
    import("react").SetStateAction<Set<number>>
  >;
  setTaskId: import("react").Dispatch<
    import("react").SetStateAction<number | null>
  >;
  summaryIds: Set<number>;
  taskId: number | null;
  today: string;
  undoDelete: ReturnType<typeof trpc.tasks.delete.useMutation>;
  undoUpdate: ReturnType<typeof trpc.tasks.update.useMutation>;
  updateCell: ReturnType<typeof trpc.tasks.update.useMutation>;
}) {
  function rowAvailable(action: RowAction, task: GanttTask) {
    if (action === "open") return !editor.state.draft;
    if (!editable || busy || editor.state.draft) return false;
    if (["up", "down", "indent", "outdent"].includes(action))
      return (
        !filtered &&
        !!rowMoveTarget(
          allTasks ?? [],
          task,
          action as "up" | "down" | "indent" | "outdent"
        )
      );
    return true;
  }
  async function addRow(
    task: GanttTask | null,
    action: "below" | "subtask" | "milestone" | "sequence",
    confirmed = false
  ) {
    if (!editable || busy || rowLock.current || editor.state.draft) return;
    if (
      task &&
      action === "subtask" &&
      !confirmed &&
      query.data?.dependencies.some(
        dep => dep.predecessorId === task.id || dep.successorId === task.id
      )
    ) {
      setConfirmSubtask(task);
      return;
    }
    rowLock.current = true;
    setRowError(null);
    try {
      const result = await createTask.mutateAsync({
        projectId,
        parentId:
          action === "subtask" ? (task?.id ?? null) : (task?.parentId ?? null),
        afterId: action === "subtask" ? null : (task?.id ?? null),
        kind:
          action === "milestone"
            ? "milestone"
            : action === "sequence"
              ? "sequence"
              : "task",
        name:
          action === "milestone"
            ? "New milestone"
            : action === "sequence"
              ? "New sequence"
              : "New task",
      });
      history.push({
        label: "add of a row",
        undo: () => undoDelete.mutateAsync({ id: result.id }),
      });
      if (task && action === "subtask")
        setCollapsed(current => {
          const next = new Set(current);
          next.delete(task.id);
          return next;
        });
      setSearch("");
      setFilter("all");
      await invalidate(projectId);
      setNewTaskId(result.id);
    } catch (error) {
      setRowError(errMsg(error));
    } finally {
      rowLock.current = false;
    }
  }
  // Why the active row sits where it does, and what the last change moved.
  const whyContext = useMemo<WhyContext | null>(() => {
    const data = query.data;
    if (!data) return null;
    const delta = (a: string, b: string) => workDayDelta(a, b, data.calendar);
    return {
      tasks: new Map(data.tasks.map(t => [t.id, t])),
      records: new Map(data.readiness.records.map(r => [r.id, r])),
      baseline: new Map(data.baseline.map(b => [b.taskId, b])),
      workDays: delta,
      fmt: day => fmtDate(day),
    };
  }, [query.data]);
  const whyId = editor.state.active?.taskId ?? taskId;
  const why = useMemo(
    () => (whyContext && whyId ? explainTask(whyId, whyContext) : null),
    [whyContext, whyId]
  );
  const whyTask = whyId ? whyContext?.tasks.get(whyId) : undefined;
  const lastSchedule = useRef<{
    projectId: number;
    tasks: NonNullable<typeof query.data>["tasks"];
  } | null>(null);
  useEffect(() => {
    const data = query.data;
    if (!data || !whyContext) return;
    const before = lastSchedule.current;
    lastSchedule.current = { projectId, tasks: data.tasks };
    if (
      !before ||
      before.projectId !== projectId ||
      before.tasks === data.tasks
    )
      return;
    const impact = scheduleImpact(
      before.tasks,
      data.tasks,
      whyContext.workDays,
      whyContext.fmt
    );
    if (impact)
      toast.message("Schedule updated", {
        description: impact.text,
        duration: 7000,
      });
  }, [query.data, projectId, whyContext]);
  /**
   * Quick entry: one line per task ("Erect Building A, 5d, 12/1"), or a pasted list.
   * New tasks go after the row that is open (same level), else at the end; each one follows the last, so a list stays in order.
   */
  async function quickAdd(text: string) {
    if (
      !editable ||
      !query.data ||
      quickBusy ||
      rowLock.current ||
      editor.state.draft
    )
      return;
    let list;
    try {
      list = parseQuickTasks(
        text,
        query.data.calendar,
        prefs.formats.dateFormat,
        today
      );
    } catch (error) {
      setQuickError(errMsg(error));
      return;
    }
    if (!list.length) return;
    rowLock.current = true;
    setQuickBusy(true);
    setQuickError(null);
    setQuickNote(null);
    const opened = taskId
      ? query.data.tasks.find(t => t.id === taskId)
      : undefined;
    let anchor =
      quickAnchor.current &&
      query.data.tasks.some(t => t.id === quickAnchor.current!.id)
        ? quickAnchor.current
        : opened
          ? { id: opened.id, parentId: opened.parentId }
          : null;
    let added = 0,
      lastId: number | null = null;
    const createdIds: number[] = [];
    try {
      for (const item of list) {
        const result = await createTask.mutateAsync({
          projectId,
          parentId: anchor?.parentId ?? null,
          afterId: anchor?.id ?? null,
          ...item,
        });
        anchor = { id: result.id, parentId: anchor?.parentId ?? null };
        lastId = result.id;
        createdIds.push(result.id);
        added++;
      }
      setQuick("");
      // The schedule never starts a task before the job does; say so instead of silently showing a later date.
      const jobStart = job.project.startDate;
      const early = jobStart
        ? list.filter(item => item.startDate && item.startDate < jobStart)
            .length
        : 0;
      setQuickNote(
        early
          ? `${early === 1 ? "1 task was" : `${early} tasks were`} given a start before the job start (${fmtDate(jobStart, { year: true })}), so the schedule holds ${early === 1 ? "it" : "them"} at the job start. Change the job's start date if the work begins earlier.`
          : null
      );
    } catch (error) {
      setQuickError(
        `${added ? `${added} of ${list.length} added, then: ` : ""}${errMsg(error)}`
      );
      // Leave what was not added in the box so nothing has to be retyped.
      setQuick(
        text
          .split(/\r?\n/)
          .filter(line => line.trim())
          .slice(added)
          .join("\n")
      );
    } finally {
      if (createdIds.length) {
        const ids = [...createdIds];
        history.push({
          label:
            ids.length === 1
              ? `add of ${list[0].name}`
              : `add of ${ids.length} tasks`,
          undo: async () => {
            for (const id of ids.reverse())
              await undoDelete.mutateAsync({ id });
            quickAnchor.current = null;
          },
        });
      }
      quickAnchor.current = anchor;
      rowLock.current = false;
      setQuickBusy(false);
      if (added) {
        setSearch("");
        setFilter("all");
        await invalidate(projectId);
        if (lastId) setQuickShown(lastId);
      }
      quickRef.current?.focus();
    }
  }
  // Bring the last quick-added row into view without opening it for editing (the cursor stays in the quick-entry box).
  const [quickShown, setQuickShown] = useState<number | null>(null);
  useEffect(() => {
    if (!quickShown) return;
    const index = rows.findIndex(row => row.task.id === quickShown);
    const node = scrollRef.current;
    if (index < 0 || !node) return;
    const top = index * ROW_HEIGHT;
    if (
      top < node.scrollTop ||
      top + ROW_HEIGHT > node.scrollTop + node.clientHeight - HEADER_HEIGHT
    )
      node.scrollTop = Math.max(0, top - node.clientHeight / 2);
    setQuickShown(null);
  }, [quickShown, rows]);
  useEffect(() => {
    if (!newTaskId) return;
    const row = rows.find(row => row.task.id === newTaskId);
    if (!row) return;
    editor.focus({ taskId: newTaskId, column: "name" });
    editor.begin(row.task, "name");
    setNewTaskId(null);
  }, [newTaskId, rows]);
  function rowAction(action: RowAction, task: GanttTask) {
    if (!rowAvailable(action, task)) return;
    setRowError(null);
    if (action === "open") {
      openTask(task.id);
      return;
    }
    if (action === "below" || action === "subtask" || action === "milestone") {
      void addRow(task, action);
      return;
    }
    if (action === "duplicate") {
      void duplicateRow(task);
      return;
    }
    if (action === "delete") {
      setDeleteTask(task);
      return;
    }
    if (action === "move" || action === "shift") {
      setDialogIds(
        selected.has(task.id) && selected.size ? [...selected] : [task.id]
      );
      setBulkDialog(action);
      return;
    }
    const target = rowMoveTarget(allTasks ?? [], task, action);
    if (target) ops.moveTasks([task.id], target.parentId, target.beforeId);
  }
  /** A copy of one row, placed right under it. A summary is copied as a single row, without its subtasks. */
  async function duplicateRow(task: GanttTask) {
    if (!editable || busy || rowLock.current || editor.state.draft) return;
    rowLock.current = true;
    setRowError(null);
    const summary = summaryIds.has(task.id);
    try {
      const result = await createTask.mutateAsync({
        projectId,
        parentId: task.parentId ?? null,
        afterId: task.id,
        kind: task.kind as "task" | "milestone" | "sequence",
        name: `${task.name} (copy)`.slice(0, 255),
        location: task.location ?? null,
        ...(summary
          ? {}
          : isTbd(task)
            ? { durationDays: task.durationDays, datesTbd: true }
            : {
                durationDays: task.durationDays,
                ...(task.startDate ? { startDate: task.startDate } : {}),
              }),
      });
      history.push({
        label: `copy of ${task.name}`,
        undo: () => undoDelete.mutateAsync({ id: result.id }),
      });
      setSearch("");
      setFilter("all");
      await invalidate(projectId);
      setNewTaskId(result.id);
      toast.success(
        summary
          ? "Row copied without its subtasks, links or crew."
          : "Task copied without its links or crew."
      );
    } catch (error) {
      setRowError(errMsg(error));
    } finally {
      rowLock.current = false;
    }
  }
  /** Sets percent complete on every checked detail row; summaries roll up on their own. */
  async function bulkPercent(value: number) {
    if (!progressable || busy || rowLock.current || editor.state.draft) return;
    const targets = (allTasks ?? []).filter(
      t => selected.has(t.id) && !summaryIds.has(t.id)
    );
    if (!targets.length) {
      toast.info("Only summary rows are selected. Their progress rolls up.");
      return;
    }
    rowLock.current = true;
    setBulkBusy(true);
    setRowError(null);
    const saved: { id: number; before: number }[] = [];
    let failure: string | null = null;
    try {
      for (const task of targets) {
        if (Math.round(task.percentComplete) === value) continue;
        try {
          await updateCell.mutateAsync({ id: task.id, percentComplete: value });
          saved.push({ id: task.id, before: task.percentComplete });
        } catch (error) {
          failure = `${task.name}: ${errMsg(error)}`;
          break;
        }
      }
    } finally {
      rowLock.current = false;
      setBulkBusy(false);
    }
    if (saved.length) {
      history.push({
        label: `${value}% on ${saved.length === 1 ? "1 task" : `${saved.length} tasks`}`,
        undo: async () => {
          for (const item of saved)
            await undoUpdate.mutateAsync({
              id: item.id,
              percentComplete: item.before,
            });
        },
        redo: async () => {
          for (const item of saved)
            await undoUpdate.mutateAsync({
              id: item.id,
              percentComplete: value,
            });
        },
      });
      await invalidate(projectId);
    }
    if (failure)
      setRowError(
        `${saved.length} of ${targets.length} updated, then: ${failure}`
      );
    else if (saved.length)
      toast.success(
        `${saved.length === 1 ? "1 task" : `${saved.length} tasks`} set to ${value}%.`
      );
    else toast.info(`Already at ${value}%.`);
  }
  async function confirmBulkDelete() {
    if (!bulkDelete || !editable || rowLock.current) return;
    rowLock.current = true;
    setBulkBusy(true);
    setRowError(null);
    let done = 0;
    try {
      for (const task of bulkDelete) {
        await removeTask.mutateAsync({ id: task.id });
        done++;
      }
      setBulkDelete(null);
      setSelected(new Set());
      toast.success(
        `${done === 1 ? "1 row" : `${done} rows`} deleted. WBS and schedule recalculated.`
      );
    } catch (error) {
      setRowError(
        `${done} of ${bulkDelete.length} deleted, then: ${errMsg(error)}`
      );
      setBulkDelete(current => current?.slice(done) ?? null);
    } finally {
      rowLock.current = false;
      setBulkBusy(false);
      if (done) {
        if (taskId && !bulkDelete.slice(done).some(t => t.id === taskId))
          setTaskId(current =>
            bulkDelete.slice(0, done).some(t => t.id === current)
              ? null
              : current
          );
        await invalidate(projectId);
      }
    }
  }
  async function confirmDelete() {
    if (!deleteTask || !editable || rowLock.current) return;
    rowLock.current = true;
    setRowError(null);
    try {
      await removeTask.mutateAsync({ id: deleteTask.id });
      setDeleteTask(null);
      setSelected(new Set());
      await invalidate(projectId);
      toast.success("Task deleted. WBS and schedule recalculated.");
    } catch (error) {
      setRowError(errMsg(error));
    } finally {
      rowLock.current = false;
    }
  }
  return {
    rowAvailable,
    rowAction,
    addRow,
    why,
    whyTask,
    bulkPercent,
    quickAdd,
    confirmDelete,
    confirmBulkDelete,
  };
}
