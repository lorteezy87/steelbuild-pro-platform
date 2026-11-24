import {
  ConfirmButton,
  NumberInput,
  SimpleSelect,
} from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { TaskDrawer } from "@/features/tasks/TaskDrawer";
import { AssignCell, buildRollups } from "@/features/tasks/AssignPopover";
import { MoveToDialog, ShiftDialog } from "@/features/tasks/BulkDialogs";
import { FullscreenButton } from "@/components/ks/FullscreenButton";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  COLUMNS,
  entryWidth,
  filterTaskIds,
  isEditColumn,
  parseQuickTasks,
  rowMoveTarget,
  type GridColumn,
} from "@/features/gantt/editing";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import {
  KeyboardShortcuts,
  type RowAction,
} from "@/features/gantt/RowControls";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { useTaskOps } from "@/features/tasks/useTaskOps";
import { useWbsDrag } from "@/features/tasks/useWbsDrag";
import {
  Timeline,
  TimelineRuler,
  type DragPreview,
  type GestureMode,
} from "@/features/gantt/Timeline";
import { FIXED_WIDTH, WbsGrid, WbsHeader } from "@/features/gantt/WbsGrid";
import { ReadinessChips, ReadinessDialog } from "@/features/gantt/Readiness";
import {
  explainTask,
  scheduleImpact,
  type WhyContext,
} from "@shared/scheduleWhy";
import {
  exportSchedule,
  ImportDialog,
  PackageDialog,
  PredCell,
  useUndoStack,
} from "@/features/gantt/ScheduleTools";
import {
  ancestorIds,
  DAY_WIDTH,
  DIVIDER_WIDTH,
  durationThrough,
  finishFor,
  HEADER_HEIGHT,
  nextWorkDay,
  ROW_HEIGHT,
  taskTree,
  timelineRange,
  shiftPreview,
  workDayDelta,
  type GanttTask,
  type Zoom,
} from "@/features/gantt/model";
import { addDays, diffDays, errMsg, fmtDate } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { usePrefs } from "@/lib/prefs";
import { DEP_TYPES } from "@shared/domain";
import {
  CalendarDays,
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  Boxes,
  Download,
  GitBranch,
  Redo2,
  ShieldCheck,
  Undo2,
  Upload,
  Tag,
  Layers,
  Trash2,
  X,
  Plus,
  Minus,
  Scan,
  Columns3,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { toast } from "sonner";
import { useJob, useJobInvalidate, useSearchParam } from "./JobContext";

type Gesture = {
  task: GanttTask;
  mode: GestureMode;
  pointerId: number;
  initialX: number;
  moved: boolean;
  preview: DragPreview;
};
type LinkType = keyof typeof DEP_TYPES;

export default function Schedule() {
  const { projectId, data: job, can } = useJob();
  const { today } = useRefData();
  const query = trpc.tasks.list.useQuery({ projectId });
  const invalidate = useJobInvalidate();
  const taskParam = useSearchParam("task");
  const { prefs } = usePrefs();
  const user = trpc.auth.me.useQuery();
  const progressable = can("task.progress") || can("task.edit");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<
    "all" | "incomplete" | "critical" | "blocked"
  >("all");
  const [readinessOpen, setReadinessOpen] = useState<{
    taskId: number | null;
  } | null>(null);
  const [showDependencies, setShowDependencies] = useState(true);
  const [columns, setColumns] = useState<GridColumn[]>(COLUMNS.map(c => c.key));
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const columnKey = `sbp.gantt.columns.v1:${user.data?.id ?? "pending"}`;
  const loadedColumns = useRef<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const selectionAnchor = useRef<number | null>(null);
  const [bulkDialog, setBulkDialog] = useState<"move" | "shift" | null>(null);
  const [dialogIds, setDialogIds] = useState<number[]>([]);
  const [deleteTask, setDeleteTask] = useState<GanttTask | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const rowLock = useRef(false);
  const [newTaskId, setNewTaskId] = useState<number | null>(null);
  const [confirmSubtask, setConfirmSubtask] = useState<GanttTask | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(containerRef);
  const editable = can("task.edit");
  const [taskId, setTaskId] = useState<number | null>(null);
  const [zoom, setZoom] = useState<Zoom>("week");
  const [fitWidth, setFitWidth] = useState<number | null>(null);
  const [critical, setCritical] = useState(false);
  const [showBaseline, setShowBaseline] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  // The pane opens just wide enough for every typed-in column; a width the user drags to is remembered on this device.
  const [paneWidth, setPaneWidthState] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("sbp.gantt.pane.v2"));
      if (saved >= 300) return saved;
    } catch {
      /* default below */
    }
    return 0;
  });
  const paneChosen = useRef(paneWidth > 0);
  const setPaneWidth = useCallback(
    (next: number | ((width: number) => number), remember = false) => {
      setPaneWidthState(width => {
        const value = typeof next === "function" ? next(width) : next;
        if (remember) {
          paneChosen.current = true;
          try {
            localStorage.setItem(
              "sbp.gantt.pane.v2",
              String(Math.round(value))
            );
          } catch {
            /* not kept */
          }
        }
        return value;
      });
    },
    []
  );
  const [showLabels, setShowLabels] = useState(() => {
    try {
      return localStorage.getItem("sbp.gantt.labels") !== "off";
    } catch {
      return true;
    }
  });
  const [quick, setQuick] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickNote, setQuickNote] = useState<string | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const quickAnchor = useRef<{ id: number; parentId: number | null } | null>(
    null
  );
  const quickRef = useRef<HTMLInputElement>(null);
  const [savingDates, setSavingDates] = useState(false);
  const [viewport, setViewport] = useState({
    top: 0,
    left: 0,
    width: 1100,
    height: 500,
  });
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [selectedDependency, setSelectedDependency] = useState<number | null>(
    null
  );
  const [linkType, setLinkType] = useState<LinkType>("FS");
  const [lag, setLag] = useState<number | null>(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const gridHeaderRef = useRef<HTMLDivElement>(null);
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const resizeRef = useRef<{ x: number; width: number } | null>(null);
  const suppressClickUntil = useRef(0);
  const pendingFocus = useRef<number | null>(null);
  const handledTaskParam = useRef<string | null>(null);
  const initializedProject = useRef<number | null>(null);
  const allTasks = query.data?.tasks;
  const filtered = !!search.trim() || filter !== "all";
  const rows = useMemo(() => {
    const tasks = allTasks ?? [];
    const keep = filterTaskIds(
      tasks,
      search,
      filter,
      id => !!query.data?.readiness.byTask[id]?.blocked
    );
    return taskTree(tasks, filtered ? new Set() : collapsed).filter(row =>
      keep.has(row.task.id)
    );
  }, [allTasks, collapsed, search, filter, filtered]);
  const summaryIds = useMemo(
    () =>
      new Set(
        (allTasks ?? [])
          .filter(t => t.isSummary || allTasks?.some(k => k.parentId === t.id))
          .map(t => t.id)
      ),
    [allTasks]
  );
  const range = useMemo(
    () =>
      timelineRange(
        allTasks ?? [],
        query.data?.baseline ?? [],
        today,
        job.project.startDate,
        job.project.deadline
      ),
    [
      allTasks,
      query.data?.baseline,
      today,
      job.project.startDate,
      job.project.deadline,
      prefs.formats.weekStart,
    ]
  );
  const dayWidth = fitWidth ?? DAY_WIDTH[zoom];
  const timelineWidth = range.days * dayWidth;
  const contentWidth = paneWidth + DIVIDER_WIDTH + timelineWidth;
  const startIndex = Math.max(
    0,
    Math.floor((viewport.top - HEADER_HEIGHT) / ROW_HEIGHT) - 6
  );
  const endIndex = Math.min(
    rows.length,
    Math.ceil((viewport.top + viewport.height - HEADER_HEIGHT) / ROW_HEIGHT) + 6
  );
  const visibleDayStart = Math.max(0, Math.floor(viewport.left / dayWidth));
  const visibleDayEnd = Math.min(
    range.days,
    Math.ceil(
      (viewport.left + Math.max(180, viewport.width - paneWidth)) / dayWidth
    )
  );
  const activeBaseline =
    !!job.project.activeBaselineId && !!query.data?.baseline.length;
  const selectedLink = query.data?.dependencies.find(
    d => d.id === selectedDependency
  );
  const taskNames = useMemo(
    () =>
      new Map([
        ...(allTasks ?? []).map(
          t => [t.id, `${t.wbs ?? ""} ${t.name}`] as const
        ),
        ...(query.data?.external ?? []).map(
          t => [t.id, `${t.projectName} / ${t.name}`] as const
        ),
      ]),
    [allTasks, query.data?.external]
  );
  const move = trpc.tasks.moveDates.useMutation({
    onError: error => toast.error(errMsg(error)),
  });
  const addLink = trpc.tasks.addDependency.useMutation({
    onError: error => toast.error(errMsg(error)),
    onSuccess: async () => {
      await invalidate(projectId);
      toast.success("Finish → Start link added.");
    },
  });
  const removeLink = trpc.tasks.removeDependency.useMutation({
    onError: error => toast.error(errMsg(error)),
    onSuccess: async () => {
      setSelectedDependency(null);
      await invalidate(projectId);
      toast.success("Dependency removed.");
    },
  });
  const updateLink = trpc.tasks.updateDependency.useMutation({
    onError: error => toast.error(errMsg(error)),
    onSuccess: async () => {
      await invalidate(projectId);
      toast.success("Dependency updated.");
    },
  });
  const ops = useTaskOps({
    projectId,
    tasks: allTasks ?? [],
    dependencies: query.data?.dependencies ?? [],
    onChanged: () => invalidate(projectId),
  });
  const updateCell = trpc.tasks.update.useMutation();
  const createTask = trpc.tasks.create.useMutation();
  const removeTask = trpc.tasks.delete.useMutation();
  const history = useUndoStack(() => invalidate(projectId), projectId);
  const undoUpdate = trpc.tasks.update.useMutation();
  const undoDelete = trpc.tasks.delete.useMutation();
  const [packageOpen, setPackageOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const editor = useGridEditor({
    rows,
    columns: columns.filter(isEditColumn),
    rights: { edit: editable, progress: progressable },
    storageKey: `sbp.gantt.draft.v1:${user.data?.id ?? "pending"}:${projectId}`,
    data: query.data,
    refresh: () => invalidate(projectId),
    scrollRef,
    today,
    onCommitted: (before, patch) => {
      // Undo puts back exactly the fields this edit sent; redo sends them again.
      const previous = Object.fromEntries(
        Object.keys(patch).map(key => [
          key,
          (before as unknown as Record<string, unknown>)[key] ?? null,
        ])
      );
      history.push({
        label: `edit of ${before.name}`,
        undo: () => undoUpdate.mutateAsync({ id: before.id, ...previous }),
        redo: () => undoUpdate.mutateAsync({ id: before.id, ...patch }),
      });
    },
  });
  const rollups = useMemo(() => buildRollups(allTasks ?? []), [allTasks]);
  const busy =
    ops.pending ||
    editor.pending ||
    updateCell.isPending ||
    createTask.isPending ||
    removeTask.isPending ||
    savingDates ||
    move.isPending ||
    addLink.isPending ||
    removeLink.isPending ||
    updateLink.isPending;

  useEffect(() => {
    setTaskId(null);
    setSelectedDependency(null);
    setSelected(new Set());
    setSearch("");
    setFilter("all");
    setRowError(null);
    setCollapsed(new Set());
    gestureRef.current = null;
    pendingFocus.current = null;
    setPreview(null);
  }, [projectId]);

  useEffect(() => {
    if (!user.data?.id || loadedColumns.current === columnKey) return;
    loadedColumns.current = columnKey;
    try {
      const stored = JSON.parse(localStorage.getItem(columnKey) ?? "null");
      if (Array.isArray(stored))
        setColumns(
          COLUMNS.filter(c => c.key === "name" || stored.includes(c.key)).map(
            c => c.key
          )
        );
    } catch {
      /* use defaults */
    }
  }, [columnKey, user.data?.id]);

  function changeColumns(next: GridColumn[]) {
    if (editor.state.draft) return;
    setColumns(next);
    if (user.data?.id)
      try {
        localStorage.setItem(columnKey, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
  }

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      setViewport(v => ({
        ...v,
        width: node.clientWidth,
        height: node.clientHeight,
        top: node.scrollTop,
        left: node.scrollLeft,
      }));
      setPaneWidth(width =>
        Math.max(
          300,
          Math.min(
            paneChosen.current
              ? width
              : entryWidth(columnsRef.current, FIXED_WIDTH) + 2,
            Math.max(300, node.clientWidth - 180)
          )
        )
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [query.isLoading, !!query.data, rows.length > 0]);

  useEffect(() => {
    if (!allTasks) return;
    const id = Number(taskParam);
    const key = taskParam ? `${projectId}:${taskParam}` : null;
    if (handledTaskParam.current === key) return;
    handledTaskParam.current = key;
    if (taskParam && Number.isInteger(id) && id > 0) {
      setTaskId(id);
      pendingFocus.current = id;
      const ancestors = ancestorIds(allTasks, id);
      setCollapsed(current => {
        if (!ancestors.some(parent => current.has(parent))) return current;
        const next = new Set(current);
        ancestors.forEach(parent => next.delete(parent));
        return next;
      });
    }
  }, [taskParam, allTasks, projectId]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node || !allTasks) return;
    const focusId = pendingFocus.current;
    if (focusId) {
      const index = rows.findIndex(r => r.task.id === focusId);
      if (index >= 0) {
        const task = rows[index].task;
        node.scrollTop = Math.max(0, index * ROW_HEIGHT - ROW_HEIGHT);
        node.scrollLeft = task.startDate
          ? Math.max(0, diffDays(range.first, task.startDate) * dayWidth - 64)
          : 0;
        pendingFocus.current = null;
        initializedProject.current = projectId;
      }
    } else if (initializedProject.current !== projectId) {
      const dates = allTasks
        .map(t => t.startDate)
        .filter((d): d is string => !!d)
        .sort();
      node.scrollLeft = Math.max(
        0,
        diffDays(range.first, dates[0] ?? today) * dayWidth - 40
      );
      initializedProject.current = projectId;
    }
    setViewport(v => ({ ...v, top: node.scrollTop, left: node.scrollLeft }));
  }, [rows, allTasks, range.first, projectId, dayWidth, today]);

  useEffect(() => {
    if (selectedLink) {
      setLinkType(selectedLink.type as LinkType);
      setLag(selectedLink.lagDays);
    }
  }, [selectedLink?.id, selectedLink?.type, selectedLink?.lagDays]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        gestureRef.current = null;
        setPreview(null);
        setSelectedDependency(null);
        // Native fullscreen normally handles Escape, but not every host/browser
        // delivers its native exit. Respect dialogs/editors, then exit explicitly.
        if (
          fs.active &&
          !event.defaultPrevented &&
          !document.querySelector(
            '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]'
          )
        )
          fs.exit();
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [fs.active, fs.exit]);

  function openTask(id: number) {
    if (Date.now() < suppressClickUntil.current) return;
    setSelectedDependency(null);
    setTaskId(id);
  }
  function closeDrawer() {
    setTaskId(null);
    if (taskParam) {
      const url = new URL(window.location.href);
      url.searchParams.delete("task");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`
      );
    }
  }
  function toggleRow(id: number) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function changeZoom(value: Zoom) {
    const node = scrollRef.current;
    const half = Math.max(0, viewport.width - paneWidth) / 2;
    const centerDay = ((node?.scrollLeft ?? 0) + half) / dayWidth;
    setFitWidth(null);
    setZoom(value);
    requestAnimationFrame(() => {
      if (node) {
        node.scrollLeft = Math.max(0, centerDay * DAY_WIDTH[value] - half);
        setViewport(v => ({ ...v, left: node.scrollLeft }));
      }
    });
  }
  function goToday() {
    const node = scrollRef.current;
    if (node)
      node.scrollLeft = Math.max(
        0,
        (diffDays(range.first, today) + 0.5) * dayWidth -
          (node.clientWidth - paneWidth) / 2
      );
  }

  const rowDrag = useWbsDrag({
    tasks: allTasks ?? [],
    enabled: editable && !busy && !filtered && !editor.state.draft,
    selection: selected,
    expanded: id => !collapsed.has(id),
    onDrop: (ids, parentId, beforeId) => {
      ops.moveTasks(ids, parentId, beforeId);
    },
  });

  function selectRow(id: number, rangeSelection: boolean) {
    if (editor.state.draft) return;
    setSelected(current => {
      const next = new Set(current);
      const from = rows.findIndex(
        row => row.task.id === selectionAnchor.current
      );
      const to = rows.findIndex(row => row.task.id === id);
      if (rangeSelection && from >= 0 && to >= 0)
        rows
          .slice(Math.min(from, to), Math.max(from, to) + 1)
          .forEach(row => next.add(row.task.id));
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    selectionAnchor.current = id;
  }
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
    action: "below" | "subtask" | "milestone",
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
        kind: action === "milestone" ? "milestone" : "task",
        name: action === "milestone" ? "New milestone" : "New task",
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
  function zoomStep(direction: number) {
    const levels: Zoom[] = ["month", "week", "day"];
    const next =
      levels[Math.max(0, Math.min(2, levels.indexOf(zoom) + direction))];
    changeZoom(next);
  }
  function fitProject() {
    const dates = (allTasks ?? [])
      .flatMap(task => [task.startDate, task.finishDate])
      .filter((day): day is string => !!day)
      .sort();
    if (!dates.length) return;
    const first = addDays(dates[0], -3);
    const span = Math.max(7, diffDays(first, dates[dates.length - 1]) + 4);
    const width =
      Math.max(160, viewport.width - paneWidth - DIVIDER_WIDTH - 20) / span;
    setFitWidth(width);
    setZoom(width >= 28 ? "day" : width >= 9 ? "week" : "month");
    requestAnimationFrame(() => {
      if (scrollRef.current)
        scrollRef.current.scrollLeft = Math.max(
          0,
          diffDays(range.first, first) * width
        );
    });
  }
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (
        !event.ctrlKey ||
        !event.deltaY ||
        event.clientX <
          node.getBoundingClientRect().left + paneWidth + DIVIDER_WIDTH
      )
        return;
      event.preventDefault();
      zoomStep(event.deltaY < 0 ? 1 : -1);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [
    zoom,
    dayWidth,
    paneWidth,
    viewport.width,
    !!query.data,
    rows.length > 0,
  ]);

  function begin(
    event: PointerEvent<HTMLElement>,
    task: GanttTask,
    mode: GestureMode
  ) {
    if (
      !(mode === "progress" ? progressable : editable) ||
      busy ||
      !!editor.state.draft ||
      (summaryIds.has(task.id) && mode !== "move") ||
      !task.startDate ||
      !task.finishDate ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    const rect = bodyRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const draft: DragPreview = {
      taskId: task.id,
      mode,
      start: task.startDate,
      finish: task.finishDate,
      duration: task.durationDays,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      targetId: null,
      changed: false,
      percentComplete: task.percentComplete,
      shift: summaryIds.has(task.id)
        ? { dates: new Map(), workDays: 0 }
        : undefined,
    };
    gestureRef.current = {
      task,
      mode,
      pointerId: event.pointerId,
      initialX: draft.x,
      moved: false,
      preview: draft,
    };
    setPreview(draft);
    setSelectedDependency(null);
  }
  function drag(event: PointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    const data = query.data;
    const rect = bodyRef.current?.getBoundingClientRect();
    if (
      !gesture ||
      gesture.pointerId !== event.pointerId ||
      !data ||
      !rect ||
      !gesture.task.startDate ||
      !gesture.task.finishDate
    )
      return;
    const node = scrollRef.current;
    const scrollRect = node?.getBoundingClientRect();
    if (node && scrollRect) {
      if (event.clientX > scrollRect.right - 30) node.scrollLeft += dayWidth;
      else if (
        event.clientX < scrollRect.left + paneWidth + 25 &&
        node.scrollLeft > 0
      )
        node.scrollLeft -= dayWidth;
      if (event.clientY > scrollRect.bottom - 25) node.scrollTop += ROW_HEIGHT;
      else if (
        event.clientY < scrollRect.top + HEADER_HEIGHT + 25 &&
        node.scrollTop > 0
      )
        node.scrollTop -= ROW_HEIGHT;
    }
    const currentRect = bodyRef.current?.getBoundingClientRect() ?? rect;
    const x = event.clientX - currentRect.left;
    const y = event.clientY - currentRect.top;
    const delta = Math.round((x - gesture.initialX) / dayWidth);
    gesture.moved ||= Math.abs(x - gesture.initialX) > 3;
    const draft = { ...gesture.preview, x, y, changed: delta !== 0 };
    if (gesture.mode === "progress") {
      const startX = diffDays(range.first, gesture.task.startDate) * dayWidth;
      const width = Math.max(
        8,
        (diffDays(gesture.task.startDate, gesture.task.finishDate) + 1) *
          dayWidth
      );
      draft.percentComplete = Math.max(
        0,
        Math.min(100, Math.round(((x - startX) / width) * 100))
      );
      draft.changed =
        draft.percentComplete !== Math.round(gesture.task.percentComplete);
    } else if (gesture.mode === "link") {
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-gantt-task]");
      const targetId = Number(target?.dataset.ganttTask);
      draft.targetId =
        targetId && targetId !== gesture.task.id && !summaryIds.has(targetId)
          ? targetId
          : null;
      draft.changed = gesture.moved;
    } else if (gesture.mode === "move" && draft.shift) {
      // Summary / sequence bar: shift every detail task by whole work days.
      const n = workDayDelta(
        gesture.task.startDate,
        addDays(gesture.task.startDate, delta),
        data.calendar
      );
      if (n !== draft.shift.workDays || (n !== 0 && !draft.shift.dates.size)) {
        const dates = shiftPreview(
          data.tasks,
          gesture.task.id,
          n,
          data.calendar
        );
        const own = dates.get(gesture.task.id);
        dates.delete(gesture.task.id);
        draft.start = own?.start ?? gesture.task.startDate;
        draft.finish = own?.finish ?? gesture.task.finishDate;
        draft.shift = { dates, workDays: n };
      }
      draft.duration = gesture.task.durationDays;
      draft.changed = n !== 0;
    } else if (gesture.mode === "move") {
      draft.start = nextWorkDay(
        addDays(gesture.task.startDate, delta),
        data.calendar
      );
      draft.finish =
        gesture.task.kind === "milestone"
          ? draft.start
          : finishFor(draft.start, gesture.task.durationDays, data.calendar);
    } else {
      draft.duration = durationThrough(
        gesture.task.startDate,
        addDays(gesture.task.finishDate, delta),
        data.calendar
      );
      draft.finish = finishFor(
        gesture.task.startDate,
        draft.duration,
        data.calendar
      );
      draft.changed = draft.duration !== gesture.task.durationDays;
    }
    gesture.preview = draft;
    setPreview(draft);
  }
  function end(event: PointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    setPreview(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (gesture.moved || gesture.preview.changed || gesture.mode !== "move")
      suppressClickUntil.current = Date.now() + 350;
    if (!(gesture.mode === "progress" ? progressable : editable) || busy)
      return;
    const draft = gesture.preview;
    if (gesture.mode === "progress") {
      if (draft.changed && draft.percentComplete !== undefined) {
        editor.begin(
          gesture.task,
          "percentComplete",
          String(draft.percentComplete)
        );
        // Save on the next frame after the reducer has retained the progress draft.
        requestAnimationFrame(() => {
          void editor.save("down");
        });
      }
    } else if (gesture.mode === "link") {
      if (draft.targetId)
        addLink.mutate({
          predecessorId: gesture.task.id,
          successorId: draft.targetId,
          type: "FS",
          lagDays: 0,
        });
      else if (gesture.moved)
        toast.message(
          "Drop the end handle onto another detail bar to link tasks."
        );
    } else if (draft.changed && draft.shift)
      void commitShift(draft.shift.workDays, gesture.task.id);
    else if (draft.changed) void commitDates(gesture.task, draft);
  }
  async function commitShift(workDays: number, id: number) {
    setSavingDates(true);
    try {
      await ops.shift([id], workDays);
      await query.refetch();
    } finally {
      setSavingDates(false);
    }
  }
  async function commitDates(task: GanttTask, draft: DragPreview) {
    setSavingDates(true);
    try {
      await move.mutateAsync({
        id: task.id,
        startDate: draft.start,
        ...(draft.mode === "resize" ? { durationDays: draft.duration } : {}),
      });
      await invalidate(projectId);
      const result = await query.refetch();
      const saved = result.data?.tasks.find(t => t.id === task.id);
      if (saved?.constraintViolated)
        toast.warning(
          "Schedule updated. This task violates its finish constraint; inspect the task dates."
        );
      else if (saved?.startDate && saved.startDate !== draft.start)
        toast.message(
          `Dependencies moved the start to ${fmtDate(saved.startDate)}.`,
          {
            description:
              "Automatic scheduling keeps predecessor limits in force.",
          }
        );
      else
        toast.success(
          draft.mode === "resize"
            ? "Duration updated. Schedule recalculated."
            : "Task moved. Schedule recalculated."
        );
    } catch {
      /* The mutation's onError displays the server's exact message. */
    } finally {
      setSavingDates(false);
    }
  }
  function cancelDrag() {
    gestureRef.current = null;
    setPreview(null);
    suppressClickUntil.current = Date.now() + 350;
  }

  if (query.isLoading) return <Loading label="Loading job schedule…" />;
  if (query.error || !query.data) return <ErrorState error={query.error} />;
  const rulerProps = {
    first: range.first,
    days: range.days,
    dayWidth,
    zoom,
    visibleDayStart,
    visibleDayEnd,
    today,
  };
  const externalCount = query.data.dependencies.filter(d =>
    query.data.external.some(
      t => t.id === d.predecessorId || t.id === d.successorId
    )
  ).length;

  return (
    <div
      ref={containerRef}
      data-fs-flex
      className="bg-[var(--ks-paper)] p-4 text-[var(--ks-ink)]"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2 [&_button]:min-h-11">
        <div className="mr-auto flex items-center gap-2">
          <CalendarDays className="size-4 text-muted-foreground" />
          <h2 className="label-caps text-[11px] text-[var(--ks-ink)]">
            Erection schedule
          </h2>
          <span className="num text-[11.5px] text-muted-foreground">
            {rows.length} / {allTasks?.length ?? 0} rows
          </span>
        </div>
        {editable && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !!editor.state.draft}
            onClick={() => void addRow(null, "below")}
          >
            <Plus className="size-4" />
            Add task
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom out"
          onClick={() => zoomStep(-1)}
        >
          <Minus className="size-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="Zoom in"
          onClick={() => zoomStep(1)}
        >
          <Plus className="size-4" />
        </Button>
        <Button size="sm" variant="outline" onClick={fitProject}>
          <Scan className="size-4" />
          Fit project
        </Button>
        <FullscreenButton active={fs.active} onToggle={fs.toggle} />
        <div className="inline-flex" aria-label="Timeline zoom">
          {(["day", "week", "month"] as Zoom[]).map(value => (
            <Button
              key={value}
              size="sm"
              variant={zoom === value ? "secondary" : "outline"}
              className="h-8 rounded-none first:rounded-l-[3px] last:rounded-r-[3px]"
              aria-pressed={zoom === value}
              onClick={() => changeZoom(value)}
            >
              {value[0].toUpperCase() + value.slice(1)}
            </Button>
          ))}
        </div>
        <Button
          size="sm"
          className="h-8"
          variant={critical ? "secondary" : "outline"}
          aria-pressed={critical}
          onClick={() => setCritical(v => !v)}
        >
          <GitBranch className="size-3.5" /> Critical path
        </Button>
        <Button
          size="sm"
          className="h-8"
          variant={showBaseline && activeBaseline ? "secondary" : "outline"}
          disabled={!activeBaseline}
          aria-pressed={showBaseline && activeBaseline}
          title={
            activeBaseline
              ? "Compare against the active baseline"
              : "Save and activate a baseline in the Baselines tab"
          }
          onClick={() => setShowBaseline(v => !v)}
        >
          <Layers className="size-3.5" /> Baseline
        </Button>
        <Button size="sm" className="h-8" variant="outline" onClick={goToday}>
          <Crosshair className="size-3.5" /> Today
        </Button>
        <Button
          size="sm"
          className="h-8 px-2"
          variant="outline"
          title="Expand all summary rows"
          aria-label="Expand all summary rows"
          onClick={() => setCollapsed(new Set())}
        >
          <ChevronsUpDown className="size-3.5" />
        </Button>
        <Button
          size="sm"
          className="h-8 px-2"
          variant="outline"
          title="Collapse all summary rows"
          aria-label="Collapse all summary rows"
          onClick={() => setCollapsed(new Set(summaryIds))}
        >
          <ChevronsDownUp className="size-3.5" />
        </Button>
        <KeyboardShortcuts />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <Input
          aria-label="Search schedule"
          placeholder="Search tasks, WBS, location…"
          className="h-11 w-64"
          value={search}
          disabled={!!editor.state.draft}
          onChange={event => setSearch(event.target.value)}
        />
        <select
          aria-label="Filter schedule"
          className="h-11 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2"
          value={filter}
          disabled={!!editor.state.draft}
          onChange={event => setFilter(event.target.value as typeof filter)}
        >
          <option value="all">All tasks</option>
          <option value="incomplete">Incomplete tasks</option>
          <option value="critical">Critical tasks</option>
          <option value="blocked">Blocked tasks</option>
        </select>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={!!editor.state.draft}
            >
              <Columns3 className="size-4" />
              Columns
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-56">
            <h3 className="mb-2 text-xs font-semibold">Visible columns</h3>
            {COLUMNS.map(column => (
              <label
                key={column.key}
                className="flex min-h-11 items-center gap-3 text-xs"
              >
                <input
                  type="checkbox"
                  checked={columns.includes(column.key)}
                  disabled={column.key === "name"}
                  onChange={event =>
                    changeColumns(
                      COLUMNS.filter(
                        c =>
                          c.key === "name" ||
                          (c.key === column.key
                            ? event.target.checked
                            : columns.includes(c.key))
                      ).map(c => c.key)
                    )
                  }
                />
                {column.label}
              </label>
            ))}
            <p className="text-[10px] text-muted-foreground">
              Remembered for your user in this browser.
            </p>
          </PopoverContent>
        </Popover>
        <Button
          size="sm"
          variant={showDependencies ? "secondary" : "outline"}
          className="min-h-11"
          aria-pressed={showDependencies}
          onClick={() => {
            setShowDependencies(value => !value);
            setSelectedDependency(null);
          }}
        >
          <GitBranch className="size-4" />
          Dependency lines
        </Button>
        {editable && (
          <>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={!history.next || history.busy}
              title={
                history.next
                  ? `Undo ${history.next} (Ctrl+Z)`
                  : "Nothing to undo"
              }
              aria-label={history.next ? `Undo ${history.next}` : "Undo"}
              onClick={() => void history.undo()}
            >
              <Undo2 className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={!history.nextRedo || history.busy}
              title={
                history.nextRedo
                  ? `Redo ${history.nextRedo} (Ctrl+Y)`
                  : "Nothing to redo"
              }
              aria-label={
                history.nextRedo ? `Redo ${history.nextRedo}` : "Redo"
              }
              onClick={() => void history.redo()}
            >
              <Redo2 className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => setPackageOpen(true)}
            >
              <Boxes className="size-4" />
              Steel package
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="size-4" />
              Import
            </Button>
          </>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={!query.data?.tasks.length}
            >
              <Download className="size-4" />
              Export
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-64 space-y-1 p-2 text-[13px]"
          >
            <button
              type="button"
              className="block w-full rounded px-2 py-2 text-left hover:bg-[var(--ks-surface)]"
              onClick={() =>
                query.data &&
                exportSchedule(
                  "csv",
                  query.data,
                  `${job.project.code} ${job.project.name}`
                )
              }
            >
              <span className="font-medium">CSV for a spreadsheet</span>
              <span className="block text-[12px] text-muted-foreground">
                One row per task with dates, links, float and readiness
              </span>
            </button>
            <button
              type="button"
              className="block w-full rounded px-2 py-2 text-left hover:bg-[var(--ks-surface)]"
              onClick={() =>
                query.data &&
                exportSchedule(
                  "json",
                  query.data,
                  `${job.project.code} ${job.project.name}`
                )
              }
            >
              <span className="font-medium">JSON (full data)</span>
              <span className="block text-[12px] text-muted-foreground">
                Tasks, links, readiness records and the calendar
              </span>
            </button>
          </PopoverContent>
        </Popover>
        <Button
          size="sm"
          variant="outline"
          className="min-h-11"
          onClick={() => setReadinessOpen({ taskId: null })}
        >
          <ShieldCheck className="size-4" />
          Readiness
          {(() => {
            const open =
              query.data?.readiness.records.filter(r => r.status !== "complete")
                .length ?? 0;
            const blocked = Object.values(
              query.data?.readiness.byTask ?? {}
            ).filter(s => s.blocked).length;
            return open ? (
              <span
                className={cn(
                  "num ml-1 rounded-sm px-1 text-[11px]",
                  blocked
                    ? "bg-[var(--ks-red-strong)] text-white"
                    : "bg-[var(--ks-rule-soft)]"
                )}
              >
                {blocked ? `${blocked} blocked` : `${open} open`}
              </span>
            ) : null;
          })()}
        </Button>
        <Button
          size="sm"
          variant={showLabels ? "secondary" : "outline"}
          className="min-h-11"
          aria-pressed={showLabels}
          onClick={() =>
            setShowLabels(value => {
              try {
                localStorage.setItem("sbp.gantt.labels", value ? "off" : "on");
              } catch {
                /* not kept */
              }
              return !value;
            })
          }
        >
          <Tag className="size-4" />
          Bar labels
        </Button>
        {filtered && (
          <span className="text-muted-foreground">
            Parents retained · reorder disabled while filtered
          </span>
        )}
        {!!selected.size && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <span>{selected.size} selected</span>
            {editable && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  disabled={busy || !!editor.state.draft}
                  onClick={() => {
                    setDialogIds([...selected]);
                    setBulkDialog("move");
                  }}
                >
                  Move to…
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  disabled={busy || !!editor.state.draft}
                  onClick={() => {
                    setDialogIds([...selected]);
                    setBulkDialog("shift");
                  }}
                >
                  Shift dates…
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11"
              disabled={!!editor.state.draft}
              onClick={() => setSelected(new Set())}
            >
              Clear selection
            </Button>
          </div>
        )}
      </div>
      {editor.state.draft && (
        <div
          className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-rule-soft)] p-2 text-xs"
          aria-live="polite"
        >
          <span className="font-medium">
            Editing{" "}
            {
              COLUMNS.find(c => c.key === editor.state.draft?.cell.column)
                ?.label
            }
            : {editor.state.draft.original.name}
          </span>
          <Input
            aria-label="Retained draft value"
            className="h-11 min-w-24 flex-1"
            value={editor.state.draft.text}
            readOnly={editor.pending}
            onChange={event => editor.change(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                void editor.save(
                  event.key === "Enter"
                    ? "down"
                    : event.shiftKey
                      ? "backtab"
                      : "tab"
                );
              } else if (event.key === "Escape") {
                event.preventDefault();
                editor.cancel();
              }
            }}
          />
          <Button
            size="sm"
            className="min-h-11"
            disabled={editor.pending}
            onClick={() =>
              void editor.save("down", !!editor.state.draft?.conflict)
            }
          >
            {editor.pending
              ? "Saving…"
              : editor.state.draft.conflict
                ? "Overwrite by retry"
                : editor.state.draft.error
                  ? "Retry save"
                  : "Save"}
          </Button>
          {editor.state.draft.conflict && (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={editor.pending}
              onClick={() => void editor.reloadLatest()}
            >
              Reload latest
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="min-h-11"
            disabled={editor.pending}
            onClick={editor.cancel}
          >
            Revert
          </Button>
          {editor.state.draft.error && (
            <p
              id="gantt-edit-error"
              role="alert"
              className="w-full text-[var(--ks-red-strong)]"
            >
              {editor.state.draft.error}
            </p>
          )}
        </div>
      )}
      {importOpen && (
        <ImportDialog
          open
          onClose={() => setImportOpen(false)}
          projectId={projectId}
          onImported={async entry => {
            history.push(entry);
            setSearch("");
            setFilter("all");
            await invalidate(projectId);
          }}
        />
      )}
      {packageOpen && (
        <PackageDialog
          open
          onClose={() => setPackageOpen(false)}
          projectId={projectId}
          onInserted={async entry => {
            history.push(entry);
            setSearch("");
            setFilter("all");
            await invalidate(projectId);
          }}
        />
      )}
      {query.data && readinessOpen && (
        <ReadinessDialog
          open
          onClose={() => setReadinessOpen(null)}
          projectId={projectId}
          data={query.data}
          canEdit={editable}
          focusTaskId={readinessOpen.taskId}
          onChanged={() => invalidate(projectId)}
        />
      )}
      {editable && (
        <form
          className="mb-2 flex flex-wrap items-start gap-2"
          onSubmit={event => {
            event.preventDefault();
            void quickAdd(quick);
          }}
        >
          <div className="min-w-[280px] flex-1">
            <Input
              ref={quickRef}
              aria-label="Quick add tasks"
              aria-describedby="quick-add-help"
              aria-invalid={!!quickError}
              className="h-11"
              placeholder="Quick add: Erect Building A, 5d, 12/1   (Enter adds it; paste a list to add many)"
              value={quick}
              disabled={quickBusy}
              onChange={event => {
                setQuick(event.target.value);
                if (quickError) setQuickError(null);
              }}
              onPaste={event => {
                const pasted = event.clipboardData.getData("text");
                // A pasted list goes in as one task per line instead of being squeezed into this one-line box.
                if (/\r?\n/.test(pasted.trim())) {
                  event.preventDefault();
                  void quickAdd(pasted);
                }
              }}
            />
            <p
              id="quick-add-help"
              className="mt-1 text-[11.5px] text-muted-foreground"
            >
              Name, then days (5d, 2w) and start (12/1, today, or TBD) if you
              have them. 0d or "MS: name" makes a milestone. It is added after
              the open row, or at the end. In the grid, a date cell also takes
              t, tom, +3, -2 and TBD.
            </p>
            {quickError && (
              <p
                role="alert"
                className="mt-1 text-xs text-[var(--ks-red-strong)]"
              >
                {quickError}
              </p>
            )}
            {quickNote && (
              <p
                role="status"
                className="mt-1 text-xs text-[var(--ks-amber-strong,#92400e)]"
              >
                {quickNote}
              </p>
            )}
          </div>
          <Button
            type="submit"
            size="sm"
            className="min-h-11"
            disabled={
              !quick.trim() || quickBusy || busy || !!editor.state.draft
            }
          >
            {quickBusy ? "Adding…" : "Add"}
          </Button>
        </form>
      )}
      {/* Fixed height on purpose: this line changes with the active row, and the grid under it must never move under the pointer. */}
      {rows.length > 0 && (
        <p
          role="status"
          aria-label="Why this task is scheduled here"
          title={
            why?.short && whyTask ? `${whyTask.name}: ${why.short}` : undefined
          }
          className={cn(
            "mb-2 line-clamp-2 h-[46px] overflow-hidden rounded-md border px-3 py-1.5 text-[12.5px] leading-[16px]",
            why?.level === "late"
              ? "border-[var(--ks-red-strong)]/40 bg-[var(--ks-red-strong)]/5"
              : "border-[var(--ks-rule)] bg-[var(--ks-rule-soft)]"
          )}
        >
          {why?.short && whyTask ? (
            <>
              <span className="font-semibold text-[var(--ks-ink)]">
                Why {whyTask.wbs ? `${whyTask.wbs} ` : ""}
                {whyTask.name}
                {whyTask.startDate
                  ? ` starts ${fmtDate(whyTask.startDate)}`
                  : ""}
                :
              </span>{" "}
              <span className="text-[var(--ks-ink-2)]">{why.short}</span>
            </>
          ) : (
            <span className="text-muted-foreground">
              Click a task to see why it is scheduled where it is: the
              predecessor, readiness gate or constraint that sets its start.
              Hover this line for the full text when it is long.
            </span>
          )}
        </p>
      )}
      {rowError && !deleteTask && (
        <p role="alert" className="mb-2 text-xs text-[var(--ks-red-strong)]">
          {rowError}
        </p>
      )}
      {selectedLink && (
        <div className="mb-2 flex flex-wrap items-center gap-2 border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 py-2 text-[12px]">
          <GitBranch className="size-3.5 shrink-0 text-[var(--ks-accent-ink)]" />
          <span
            className="min-w-0 flex-1 truncate"
            title={`${taskNames.get(selectedLink.predecessorId)} → ${taskNames.get(selectedLink.successorId)}`}
          >
            {taskNames.get(selectedLink.predecessorId)} →{" "}
            {taskNames.get(selectedLink.successorId)}
          </span>
          {editable ? (
            <>
              <SimpleSelect
                value={linkType}
                options={DEP_TYPES}
                onChange={v => v && setLinkType(v)}
                className="h-7 w-[155px]"
                size="sm"
                disabled={busy}
              />
              <span className="label-caps">Lag days</span>
              <NumberInput
                value={lag}
                onChange={setLag}
                min={-365}
                className="h-7 w-[70px]"
                disabled={busy}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7"
                disabled={busy || lag === null || lag < -365 || lag > 365}
                onClick={() =>
                  lag !== null &&
                  updateLink.mutate({
                    id: selectedLink.id,
                    type: linkType,
                    lagDays: lag,
                  })
                }
              >
                Apply
              </Button>
              <ConfirmButton
                title="Remove this dependency?"
                body="The successor schedule will be recalculated."
                destructive
                disabled={busy}
                confirmLabel="Remove link"
                onConfirm={() => removeLink.mutate({ id: selectedLink.id })}
              >
                <Trash2 className="size-3.5" /> Remove
              </ConfirmButton>
            </>
          ) : (
            <span className="num">
              {selectedLink.type} · {selectedLink.lagDays}d lag
            </span>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            aria-label="Close dependency details"
            onClick={() => setSelectedDependency(null)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      {!rows.length ? (
        <EmptyState
          title={filtered ? "No matching tasks." : "No schedule tasks yet."}
          body={
            filtered
              ? "Change the search or filter to show more tasks."
              : "Use Add task above, or add erection sequences in Sequences & Tasks."
          }
        />
      ) : (
        <div
          ref={scrollRef}
          data-fs-grow
          className="relative isolate h-[calc(100vh-345px)] min-h-[340px] overflow-auto border border-[var(--ks-rule)] bg-[var(--ks-paper)]"
          onScroll={event => {
            const node = event.currentTarget;
            setViewport(v => ({
              ...v,
              top: node.scrollTop,
              left: node.scrollLeft,
            }));
          }}
        >
          <div style={{ width: contentWidth }}>
            <div
              className="sticky top-0 z-40 flex"
              style={{ width: contentWidth, height: HEADER_HEIGHT }}
            >
              <WbsHeader
                paneWidth={paneWidth}
                headerRef={gridHeaderRef}
                gridRef={gridBodyRef}
                columns={columns}
              />
              <div
                className="sticky z-40 shrink-0 bg-[var(--ks-graphite-3)]"
                style={{ left: paneWidth, width: DIVIDER_WIDTH }}
              />
              <TimelineRuler {...rulerProps} />
            </div>
            <div className="flex items-start" style={{ width: contentWidth }}>
              <WbsGrid
                editable={editable}
                progressable={progressable}
                busy={busy}
                editor={editor}
                columns={columns}
                selected={selected}
                onSelect={selectRow}
                onAction={rowAction}
                available={rowAvailable}
                drag={rowDrag}
                preds={task =>
                  query.data ? (
                    <PredCell
                      task={task}
                      data={query.data}
                      editable={editable && !busy}
                      onSaved={async entry => {
                        history.push(entry);
                        await invalidate(projectId);
                      }}
                    />
                  ) : null
                }
                ready={task => (
                  <ReadinessChips
                    state={query.data?.readiness.byTask[task.id]}
                    onOpen={() => setReadinessOpen({ taskId: task.id })}
                  />
                )}
                blocked={task =>
                  !!query.data?.readiness.byTask[task.id]?.blocked
                }
                crew={task => (
                  <AssignCell
                    ops={ops}
                    taskId={task.id}
                    title={`${task.wbs ?? ""} ${task.name}`}
                    rollup={rollups.get(task.id)}
                    editable={editable}
                    emptyLabel="Assign"
                  />
                )}
                rows={rows}
                startIndex={startIndex}
                endIndex={endIndex}
                paneWidth={paneWidth}
                selectedId={taskId}
                collapsed={collapsed}
                headerRef={gridHeaderRef}
                gridRef={gridBodyRef}
                onToggle={toggleRow}
                onOpen={openTask}
              />
              <div
                role="separator"
                tabIndex={0}
                aria-label="Resize WBS pane"
                aria-orientation="vertical"
                aria-valuemin={300}
                aria-valuemax={Math.max(300, viewport.width - 180)}
                aria-valuenow={paneWidth}
                className="sticky z-30 shrink-0 cursor-col-resize bg-[var(--ks-rule)] hover:bg-[var(--ks-accent)] focus:bg-[var(--ks-accent)]"
                style={{
                  left: paneWidth,
                  width: DIVIDER_WIDTH,
                  height: rows.length * ROW_HEIGHT + 17,
                  touchAction: "none",
                }}
                onPointerDown={event => {
                  resizeRef.current = { x: event.clientX, width: paneWidth };
                  event.currentTarget.setPointerCapture(event.pointerId);
                  event.preventDefault();
                }}
                onPointerMove={event => {
                  if (resizeRef.current)
                    setPaneWidth(
                      Math.max(
                        300,
                        Math.min(
                          Math.max(300, viewport.width - 180),
                          resizeRef.current.width +
                            event.clientX -
                            resizeRef.current.x
                        )
                      )
                    );
                }}
                onPointerUp={event => {
                  if (resizeRef.current) setPaneWidth(width => width, true);
                  resizeRef.current = null;
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={() => {
                  resizeRef.current = null;
                }}
                onKeyDown={event => {
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    setPaneWidth(w =>
                      Math.max(
                        300,
                        Math.min(
                          Math.max(300, viewport.width - 180),
                          w + (event.key === "ArrowRight" ? 24 : -24)
                        )
                      )
                    );
                  }
                }}
              />
              <Timeline
                {...rulerProps}
                rows={rows}
                labels={showLabels}
                dependencies={showDependencies ? query.data.dependencies : []}
                external={query.data.external}
                baseline={query.data.baseline}
                startIndex={startIndex}
                endIndex={endIndex}
                selectedId={taskId}
                selectedDependency={selectedDependency}
                critical={critical}
                showBaseline={showBaseline && activeBaseline}
                editable={editable}
                progressable={progressable}
                busy={busy || !!editor.state.draft}
                preview={preview}
                bodyRef={bodyRef}
                onOpen={openTask}
                onSelectDependency={setSelectedDependency}
                onBegin={begin}
                onMove={drag}
                onEnd={end}
                onCancel={cancelDrag}
              />
            </div>
          </div>
        </div>
      )}
      <div
        className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-muted-foreground"
        aria-label="Schedule legend"
      >
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-5 border-b-[3px] border-x-[3px] border-[var(--ks-ink-2)]" />{" "}
          Summary
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 bg-[var(--ks-accent)]" /> Erection sequence
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 bg-[var(--ks-gantt-fill)]" /> Task
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rotate-45 border border-[var(--ks-ink-2)]" />{" "}
          Milestone
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-5 border-2 border-[var(--ks-red-strong)]" />{" "}
          Critical
        </span>
        <span className="flex items-center gap-1.5">
          <span className="hazard h-2.5 w-5 border border-[var(--ks-rule)]" />{" "}
          Delayed
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-5 border border-dashed border-[var(--ks-muted)]" />{" "}
          Baseline
        </span>
        {!!externalCount && (
          <span className="num">{externalCount} cross-job links (EXT)</span>
        )}
        <span className="ml-auto">
          {busy
            ? "Recalculating schedule…"
            : editable
              ? "Drag bar: move · drag summary/sequence bar: shift its tasks · right edge: resize · end circle: FS link · grip ⠿: reorder rows · Esc: cancel"
              : "Read-only schedule"}
        </span>
      </div>
      <div className="mt-1 text-[10.5px] text-muted-foreground">
        Work-calendar duration. Automatic drags set Start No Earlier Than;
        manual drags shift dates. Dragging a summary shifts its unstarted detail
        tasks by whole work days; started tasks keep actual dates.
        {query.data.tasks.some(t => t.constraintViolated) && (
          <span className="ml-2 text-[var(--ks-red-strong)]">
            A task constraint is violated. Open the flagged task to inspect it.
          </span>
        )}
      </div>
      {ops.dialog}
      <MoveToDialog
        open={bulkDialog === "move"}
        onOpenChange={open => !open && setBulkDialog(null)}
        ops={ops}
        tasks={allTasks ?? []}
        ids={dialogIds}
      />
      <ShiftDialog
        open={bulkDialog === "shift"}
        onOpenChange={open => !open && setBulkDialog(null)}
        ops={ops}
        ids={dialogIds}
        title={`${dialogIds.length} selected rows`}
      />
      <AlertDialog
        open={!!deleteTask}
        onOpenChange={open => {
          if (!open && !removeTask.isPending) {
            setDeleteTask(null);
            setRowError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleteTask?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This uses the existing task deletion rules. Its entire subtree,
              assignments, checklists and dependency links will be deleted. This
              cannot be undone. Existing time-entry restrictions, if any, are
              enforced by the server.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {rowError && (
            <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
              {rowError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeTask.isPending}>
              Cancel
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={removeTask.isPending}
              onClick={() => void confirmDelete()}
            >
              {removeTask.isPending ? "Deleting…" : "Delete task and subtasks"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!confirmSubtask}
        onOpenChange={open => !open && setConfirmSubtask(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Turn “{confirmSubtask?.name}” into a summary?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Adding a subtask makes this a summary. Its dates and progress will
              roll up from its children and its dependency links will be
              removed. Re-link the detail tasks afterward if needed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              onClick={() => {
                const task = confirmSubtask;
                setConfirmSubtask(null);
                if (task) void addRow(task, "subtask", true);
              }}
            >
              Add subtask and remove links
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <TaskDrawer
        projectId={projectId}
        taskId={taskId}
        onClose={closeDrawer}
        onChanged={() => void invalidate(projectId)}
      />
    </div>
  );
}
