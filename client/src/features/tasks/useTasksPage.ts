import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useLocation, useSearch } from "wouter";
import { toast } from "sonner";
import { type NewTaskTarget } from "@/features/tasks/GridControls";
import {
  buildRollups,
  rollupFor,
  type Rollup,
} from "@/features/tasks/AssignPopover";
import { useTaskOps } from "@/features/tasks/useTaskOps";
import { useWbsDrag } from "@/features/tasks/useWbsDrag";
import { whyContextOf } from "@/features/gantt/why";
import { errMsg, fmtDate } from "@/lib/format";
import { explainTask } from "@shared/scheduleWhy";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { SCHEDULE_HEALTH, TASK_STATUSES } from "@shared/domain";
import {
  leafIds,
  structureBlock,
  structureMoves,
  type StructureAction,
} from "@shared/taskOps";
import { useJobInvalidate } from "../../pages/job/JobContext";
import { sortRows, VIEW_COLUMNS } from "@shared/views";
import { useSavedViews } from "@/features/views/useSavedViews";
import { groupedOrder } from "@/features/views/ViewTable";
import { type Task } from "./taskListTypes";

export function useTasksPage({
  can,
  projectId,
}: {
  can: (priv: string) => boolean;
  projectId: number;
}) {
  const invalidate = useJobInvalidate();
  const utils = trpc.useUtils();
  const { ref } = useRefData();
  const q = trpc.tasks.list.useQuery({ projectId });
  // On a phone the filter row is folded away so the task list is on screen when the tab opens.
  const [showFilters, setShowFilters] = useState(false);
  const [kind, setKind] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [health, setHealth] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<string | null>(null);
  const [critical, setCritical] = useState(false);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<"tree" | "flat">("tree");
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const urlSearch = useSearch();
  const queryTask = new URLSearchParams(urlSearch).get("task");
  const [taskId, setTaskId] = useState<number | null>(() =>
    queryTask && Number(queryTask) > 0 ? Number(queryTask) : null
  );
  const [creating, setCreating] = useState<NewTaskTarget | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const lastChecked = useRef<number | null>(null);
  const [moveIds, setMoveIds] = useState<number[] | null>(null);
  const [shiftIds, setShiftIds] = useState<number[] | null>(null);
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [location, navigate] = useLocation();
  useEffect(() => {
    setTaskId(queryTask && Number(queryTask) > 0 ? Number(queryTask) : null);
  }, [queryTask, projectId]);
  const changed = async () => {
    await Promise.all([
      invalidate(projectId),
      utils.tasks.get.invalidate(),
      utils.tasks.mine.invalidate(),
      utils.baselines.compare.invalidate(),
    ]);
  };
  const onError = (e: unknown) => toast.error(errMsg(e));
  const update = trpc.tasks.update.useMutation({ onSuccess: changed, onError });
  const remove = trpc.tasks.delete.useMutation({
    onSuccess: async () => {
      toast.success("Task deleted.");
      await changed();
    },
    onError,
  });
  const canEdit = can("task.edit");
  const canProgress = canEdit || can("task.progress");
  const all = q.data?.tasks ?? [];
  const view = useSavedViews("tasks", {
    filters: { kind, status, health, assignee, critical, search, mode },
    explicitOpener: !!queryTask,
    apply: c => {
      setKind(c.filters.kind as string | null);
      setStatus(c.filters.status as string | null);
      setHealth(c.filters.health as string | null);
      setAssignee(c.filters.assignee as string | null);
      setCritical(c.filters.critical as boolean);
      setSearch(c.filters.search as string);
      setMode(c.filters.mode as "tree" | "flat");
    },
  });
  const columnIds = VIEW_COLUMNS.tasks.map(c => c.id);
  const value = (t: Task, field: string) =>
    field === "tons"
      ? t.erectedTons
      : field === "status"
        ? (TASK_STATUSES[t.status as keyof typeof TASK_STATUSES] ?? t.status)
        : field === "scheduleHealth"
          ? (SCHEDULE_HEALTH[
              t.scheduleHealth as keyof typeof SCHEDULE_HEALTH
            ] ?? t.scheduleHealth)
          : (t as unknown as Record<string, unknown>)[field];
  const filtering = !!(
    kind ||
    status ||
    health ||
    assignee ||
    critical ||
    search
  );
  const rows = useMemo(() => {
    const tasks = q.data?.tasks ?? [];
    const byId = new Map(tasks.map(t => [t.id, t]));
    const matches = new Set(
      tasks
        .filter(
          t =>
            (!kind || t.kind === kind) &&
            (!status || t.status === status) &&
            (!health || t.scheduleHealth === health) &&
            (!assignee ||
              t.assignments.some(a => a.userId === Number(assignee))) &&
            (!critical || (t.isCritical && !t.isSummary)) &&
            (!search ||
              `${t.wbs} ${t.name} ${t.location ?? ""}`
                .toLowerCase()
                .includes(search.toLowerCase()))
        )
        .map(t => t.id)
    );
    // Flat mode has no synthetic ancestor rows. Tree mode retains authoritative WBS order
    // and the original ancestor context, collapse, multi-select and move behavior.
    if (mode === "flat")
      return groupedOrder(
        sortRows(
          tasks.filter(t => matches.has(t.id)),
          view.config.sort,
          value
        ),
        view.config,
        value
      ).map(task => ({ task, depth: 0, context: false }));
    const included = new Set(matches);
    if (filtering)
      for (const id of matches) {
        let parent = byId.get(id)?.parentId;
        const seen = new Set<number>();
        while (parent && !seen.has(parent)) {
          seen.add(parent);
          included.add(parent);
          parent = byId.get(parent)?.parentId;
        }
      }
    const children = new Map<number | null, Task[]>();
    for (const t of tasks) {
      const parent = t.parentId && byId.has(t.parentId) ? t.parentId : null;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(t);
    }
    for (const siblings of children.values())
      siblings.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const result: { task: Task; depth: number; context: boolean }[] = [];
    const walk = (parent: number | null, depth: number) => {
      for (const t of children.get(parent) ?? []) {
        if (filtering && !included.has(t.id)) continue;
        result.push({
          task: t,
          depth,
          context: filtering && !matches.has(t.id),
        });
        if (filtering || !collapsed.has(t.id)) walk(t.id, depth + 1);
      }
    };
    walk(null, 0);
    return result;
  }, [
    q.data,
    kind,
    status,
    health,
    assignee,
    critical,
    search,
    filtering,
    collapsed,
    mode,
    view.config.sort?.field,
    view.config.sort?.dir,
    view.config.groupBy,
  ]);
  const ops = useTaskOps({
    projectId,
    tasks: all,
    dependencies: q.data?.dependencies ?? [],
    onChanged: changed,
    onNest: parentId =>
      setCollapsed(prev => {
        if (!prev.has(parentId)) return prev;
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      }),
  });
  const rollups = useMemo(() => buildRollups(all), [all]);
  useEffect(() => {
    setChecked(new Set());
    lastChecked.current = null;
  }, [projectId]);
  useEffect(() => {
    // Drop checked ids that no longer exist (deleted or moved to another job).
    setChecked(prev => {
      if (!prev.size) return prev;
      const ids = new Set(all.map(t => t.id));
      const next = new Set(Array.from(prev).filter(id => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [all]);
  const checkedIds = useMemo(() => Array.from(checked), [checked]);
  const selectionRollup = useMemo<Rollup>(() => {
    const leaves = leafIds(all, checkedIds);
    const byId = new Map(all.map(t => [t.id, t]));
    return rollupFor(
      byId,
      leaves,
      leaves.length !== 1 || checkedIds.length !== 1
    );
  }, [all, checkedIds]);
  function checkRow(id: number, index: number, event: MouseEvent) {
    event.stopPropagation();
    setChecked(prev => {
      const next = new Set(prev);
      const on = !prev.has(id);
      if (event.shiftKey && lastChecked.current != null) {
        const from = rows.findIndex(r => r.task.id === lastChecked.current);
        const [a, b] =
          from < 0
            ? [index, index]
            : [Math.min(from, index), Math.max(from, index)];
        for (let i = a; i <= b; i++) {
          if (on) next.add(rows[i].task.id);
          else next.delete(rows[i].task.id);
        }
      } else if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    lastChecked.current = id;
  }
  const allVisibleChecked =
    rows.length > 0 && rows.every(r => checked.has(r.task.id));
  const someVisibleChecked = rows.some(r => checked.has(r.task.id));
  const drag = useWbsDrag({
    tasks: all,
    enabled: canEdit && mode === "tree" && !filtering && !ops.pending,
    selection: checked,
    expanded: id => !collapsed.has(id),
    onDrop: (ids, parentId, beforeId) => {
      ops.moveTasks(ids, parentId, beforeId);
    },
  });
  function rowKeys(event: KeyboardEvent<HTMLTableRowElement>, t: Task) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter") {
      event.preventDefault();
      open(t.id);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      setChecked(prev => {
        const next = new Set(prev);
        next.has(t.id) ? next.delete(t.id) : next.add(t.id);
        return next;
      });
      lastChecked.current = t.id;
      return;
    }
    if (!event.altKey || !canEdit) return;
    const action = (
      {
        ArrowUp: "up",
        ArrowDown: "down",
        ArrowRight: "indent",
        ArrowLeft: "outdent",
      } as const
    )[event.key as "ArrowUp"];
    if (!action) return;
    event.preventDefault();
    structure(action, t);
  }
  /** Save a typed start or finish, and say why when the schedule lands on another day. */
  async function setDate(
    t: Task,
    field: "startDate" | "finishDate",
    day: string
  ) {
    await update.mutateAsync({ id: t.id, [field]: day || null });
    if (!day) return;
    const data = await utils.tasks.list.fetch({ projectId });
    const shown = data.tasks.find(x => x.id === t.id)?.[field];
    if (!shown || shown === day) return;
    const why = explainTask(t.id, whyContextOf(data)).steps[0]?.text;
    toast.warning(
      `"${t.name}" ${field === "startDate" ? "starts" : "finishes"} ${fmtDate(shown)}, not ${fmtDate(day)}.`,
      {
        description: why
          ? `Work days only. ${why.charAt(0).toUpperCase()}${why.slice(1)}.`
          : "Dates land on work days only.",
        duration: 10000,
      }
    );
  }
  /** Indent, outdent or reorder a row, or every checked row when it is one of them. Says why when it cannot. */
  function structure(action: StructureAction, t: Task) {
    if (structurePending) return;
    if (mode === "flat") {
      toast.message("Switch to the tree view to change the outline.");
      return;
    }
    const ids = checked.has(t.id) ? Array.from(checked) : [t.id];
    if (filtering && (action === "up" || action === "down")) {
      toast.message(
        "Rows cannot be reordered while the list is filtered. Clear the search and filters first."
      );
      return;
    }
    const shown = filtering ? new Set(rows.map(r => r.task.id)) : null;
    const moves = structureMoves(
      all,
      ids,
      action,
      shown ? id => shown.has(id) : undefined
    );
    if (moves.length) ops.moveMany(moves);
    else toast.message(structureBlock(all, ids, action));
  }
  function toggle(id: number) {
    setCollapsed(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  function open(id: number) {
    setTaskId(id);
    navigate(`${location.split("?")[0]}?task=${id}`);
  }
  function close() {
    setTaskId(null);
    navigate(location.split("?")[0]);
  }
  function add(t: Task, kind: string, child: boolean) {
    setCreating({
      parentId: child ? t.id : t.parentId,
      afterId: child ? undefined : t.id,
      kind,
    });
  }
  const structurePending = ops.pending || remove.isPending;
  return {
    showFilters,
    setShowFilters,
    filtering,
    setCollapsed,
    all,
    canEdit,
    mode,
    setCreating,
    setMode,
    kind,
    setKind,
    status,
    setStatus,
    health,
    setHealth,
    assignee,
    setAssignee,
    ref,
    critical,
    setCritical,
    search,
    setSearch,
    rows,
    view,
    checked,
    selectionRollup,
    ops,
    setMoveIds,
    checkedIds,
    bulkAssignOpen,
    setBulkAssignOpen,
    setShiftIds,
    setChecked,
    q,
    allVisibleChecked,
    someVisibleChecked,
    columnIds,
    value,
    taskId,
    drag,
    open,
    rowKeys,
    checkRow,
    collapsed,
    toggle,
    update,
    rollups,
    canProgress,
    structurePending,
    structure,
    setDate,
    add,
    remove,
    creating,
    changed,
    moveIds,
    shiftIds,
    close,
  };
}
