import { buildRollups } from "@/features/tasks/AssignPopover";
import { useFullscreen } from "@/hooks/useFullscreen";
import {
  COLUMNS,
  filterTaskIds,
  isEditColumn,
  isLate,
  SCHEDULE_FILTERS,
  isTbd,
  scheduleStats,
  type GridColumn,
  type ScheduleFilter,
} from "@/features/gantt/editing";
import { dateFields } from "@shared/taskDates";
import { useGridEditor } from "@/features/gantt/useGridEditor";
import { useTaskOps } from "@/features/tasks/useTaskOps";
import {
  exportSchedulePdf,
  useUndoStack,
} from "@/features/gantt/ScheduleTools";
import {
  DAY_WIDTH,
  DIVIDER_WIDTH,
  HEADER_HEIGHT,
  ROW_HEIGHT,
  taskTree,
  timelineRange,
  type GanttTask,
  type Zoom,
} from "@/features/gantt/model";
import { displayWeekStart, errMsg, fmtDateShort } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { usePrefs } from "@/lib/prefs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  useJob,
  useJobInvalidate,
  useSearchParam,
} from "../../pages/job/JobContext";
import {
  reportDateMove,
  useBarGestures,
} from "@/features/gantt/useBarGestures";
import { useScheduleQuery } from "./useScheduleQuery";
import { type LinkType } from "./linkType";

export function useScheduleState({
  can,
  job,
  projectId,
  query,
  today,
}: {
  can: ReturnType<typeof useJob>["can"];
  job: ReturnType<typeof useJob>["data"];
  projectId: number;
  query: ReturnType<typeof useScheduleQuery>;
  today: string;
}) {
  const invalidate = useJobInvalidate();
  const taskParam = useSearchParam("task");
  const { prefs } = usePrefs();
  const user = trpc.auth.me.useQuery();
  const progressable = can("task.progress") || can("task.edit");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ScheduleFilter>("all");
  // The task panel sits beside the timeline on a wide screen; on a narrow one it slides over instead.
  const [inspector, setInspector] = useState(() => {
    try {
      return localStorage.getItem("sbp.gantt.inspector") !== "off";
    } catch {
      return true;
    }
  });
  const [wide, setWide] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1280px)").matches
  );
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1280px)");
    const change = () => setWide(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const [bulkDelete, setBulkDelete] = useState<GanttTask[] | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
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
  const [paneSaved, setPaneWidthState] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("sbp.gantt.pane.v2"));
      if (saved >= 300) return saved;
    } catch {
      /* default below */
    }
    return 0;
  });
  const paneChosen = useRef(paneSaved > 0);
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
  // With the task panel open beside it, the grid gives up width so the timeline stays usable.
  const paneWidth =
    inspector && wide && taskId != null
      ? Math.min(paneSaved, Math.max(300, Math.round(viewport.width * 0.46)))
      : paneSaved;
  const [selectedDependency, setSelectedDependency] = useState<number | null>(
    null
  );
  const [linkType, setLinkType] = useState<LinkType>("FS");
  const [lag, setLag] = useState<number | null>(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const gridHeaderRef = useRef<HTMLDivElement>(null);
  const gridBodyRef = useRef<HTMLDivElement>(null);
  const resizeRef = useRef<{ x: number; width: number } | null>(null);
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
      id => !!query.data?.readiness.byTask[id]?.blocked,
      today
    );
    return taskTree(tasks, filtered ? new Set() : collapsed).filter(row =>
      keep.has(row.task.id)
    );
  }, [allTasks, collapsed, search, filter, filtered, today]);
  const jobPercent = job.project.percentComplete;
  const stats = useMemo(
    () => ({
      ...scheduleStats(
        allTasks ?? [],
        id => !!query.data?.readiness.byTask[id]?.blocked,
        today
      ),
      // The job's one % complete (by its progress method), the same figure as the portfolio and overview.
      complete: Math.round(jobPercent),
    }),
    [allTasks, query.data?.readiness.byTask, today, jobPercent]
  );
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
  const [pdfBusy, setPdfBusy] = useState(false);
  /** The schedule as it stands on screen, as a PDF. */
  const exportPdf = async (paper: "tabloid" | "letter") => {
    const data = query.data;
    if (!data || pdfBusy) return;
    setPdfBusy(true);
    try {
      const label = SCHEDULE_FILTERS.find(f => f.key === filter)?.label;
      await exportSchedulePdf({
        rows,
        dependencies: data.dependencies,
        baseline:
          showBaseline && activeBaseline
            ? new Map(data.baseline.map(b => [b.taskId, b]))
            : null,
        today,
        critical,
        links: true,
        paper,
        isLate: task => isLate(task, today),
        isTbd,
        fmtDate: fmtDateShort,
        weekStart: displayWeekStart,
        job: `${job.project.code} ${job.project.name}`,
        showing: [
          filter !== "all" && label ? `${label} only` : "",
          search.trim() ? `Search "${search.trim()}"` : "",
        ]
          .filter(Boolean)
          .join(", "),
      });
    } catch (error) {
      toast.error(`The PDF could not be made. ${errMsg(error)}`);
    } finally {
      setPdfBusy(false);
    }
  };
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
  const history = useUndoStack(() => invalidate(projectId), projectId);
  const undoUpdate = trpc.tasks.update.useMutation();
  const ops = useTaskOps({
    projectId,
    tasks: allTasks ?? [],
    dependencies: query.data?.dependencies ?? [],
    onChanged: () => invalidate(projectId),
    onUndoable: history.push,
    // A row moved under a collapsed one would vanish from the screen.
    onNest: parentId =>
      setCollapsed(current => {
        if (!current.has(parentId)) return current;
        const next = new Set(current);
        next.delete(parentId);
        return next;
      }),
  });
  const updateCell = trpc.tasks.update.useMutation();
  const createTask = trpc.tasks.create.useMutation();
  const removeTask = trpc.tasks.delete.useMutation();
  const undoDelete = trpc.tasks.delete.useMutation();
  const [packageOpen, setPackageOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const busyRef = useRef(false);
  const editor = useGridEditor({
    rows,
    columns: columns.filter(isEditColumn),
    rights: { edit: editable, progress: progressable },
    storageKey: `sbp.gantt.draft.v1:${user.data?.id ?? "pending"}:${projectId}`,
    data: query.data,
    refresh: () => invalidate(projectId),
    scrollRef,
    today,
    jobStart: job.project.startDate,
    busy: busyRef,
    onCommitted: (before, patch) => {
      // Undo puts back everything this edit touched, including what the server sets with it (status, actual dates).
      const previous =
        "name" in patch
          ? { name: before.name }
          : "percentComplete" in patch
            ? {
                percentComplete: before.percentComplete,
                status: before.status,
                actualStart: before.actualStart,
                actualFinish: before.actualFinish,
              }
            : dateFields(before);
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
    bulkBusy ||
    savingDates ||
    move.isPending ||
    addLink.isPending ||
    removeLink.isPending ||
    updateLink.isPending;
  busyRef.current = busy;
  const gestures = useBarGestures({
    data: query.data,
    editable,
    progressable,
    blocked: busy || editor.dirty,
    busy,
    summaryIds,
    dayWidth,
    paneWidth,
    rangeFirst: range.first,
    bodyRef,
    scrollRef,
    onGrab: () => setSelectedDependency(null),
    saveProgress: (task, percent) => {
      editor.begin(task, "percentComplete", String(percent));
      // Save on the next frame after the reducer has retained the progress draft.
      requestAnimationFrame(() => {
        void editor.save("down");
      });
    },
    link: (predecessorId, successorId) =>
      addLink.mutate({ predecessorId, successorId, type: "FS", lagDays: 0 }),
    shift: async (id, workDays) => {
      setSavingDates(true);
      try {
        await ops.shift([id], workDays);
        await query.refetch();
      } finally {
        setSavingDates(false);
      }
    },
    moveDates: async (task, draft) => {
      setSavingDates(true);
      try {
        await move.mutateAsync({
          id: task.id,
          startDate: draft.start,
          ...(draft.mode === "resize" ? { durationDays: draft.duration } : {}),
        });
        const dates = {
          id: task.id,
          startDate: draft.start,
          ...(draft.mode === "resize" ? { durationDays: draft.duration } : {}),
        };
        history.push({
          label: `move of ${task.name}`,
          undo: () =>
            undoUpdate.mutateAsync({ id: task.id, ...dateFields(task) }),
          redo: () => move.mutateAsync(dates),
        });
        await invalidate(projectId);
        const result = await query.refetch();
        reportDateMove(
          draft,
          result.data?.tasks.find(t => t.id === task.id)
        );
      } catch {
        /* The mutation's onError displays the server's exact message. */
      } finally {
        setSavingDates(false);
      }
    },
  });
  return {
    setTaskId,
    setSelectedDependency,
    setSelected,
    setSearch,
    setFilter,
    setRowError,
    setCollapsed,
    gestures,
    pendingFocus,
    user,
    loadedColumns,
    columnKey,
    setColumns,
    editor,
    scrollRef,
    setViewport,
    setPaneWidth,
    paneChosen,
    columnsRef,
    rows,
    allTasks,
    taskParam,
    handledTaskParam,
    range,
    dayWidth,
    initializedProject,
    selectedLink,
    setLinkType,
    setLag,
    fs,
    viewport,
    paneWidth,
    setFitWidth,
    setZoom,
    editable,
    busy,
    filtered,
    selected,
    collapsed,
    ops,
    selectionAnchor,
    bulkDelete,
    createTask,
    deleteTask,
    history,
    invalidate,
    newTaskId,
    prefs,
    progressable,
    quickAnchor,
    quickBusy,
    quickRef,
    removeTask,
    rowLock,
    setBulkBusy,
    setBulkDelete,
    setBulkDialog,
    setConfirmSubtask,
    setDeleteTask,
    setDialogIds,
    setNewTaskId,
    setQuick,
    setQuickBusy,
    setQuickError,
    setQuickNote,
    summaryIds,
    taskId,
    undoDelete,
    undoUpdate,
    updateCell,
    zoom,
    inspector,
    wide,
    visibleDayStart,
    visibleDayEnd,
    containerRef,
    stats,
    filter,
    setImportOpen,
    setPackageOpen,
    critical,
    setCritical,
    activeBaseline,
    showBaseline,
    setShowBaseline,
    showDependencies,
    setShowDependencies,
    showLabels,
    setShowLabels,
    setInspector,
    setReadinessOpen,
    columns,
    pdfBusy,
    exportPdf,
    search,
    importOpen,
    packageOpen,
    readinessOpen,
    rowError,
    lag,
    linkType,
    removeLink,
    taskNames,
    updateLink,
    bodyRef,
    contentWidth,
    endIndex,
    gridBodyRef,
    gridHeaderRef,
    resizeRef,
    rollups,
    selectedDependency,
    startIndex,
    quick,
    quickError,
    quickNote,
    bulkDialog,
    dialogIds,
    confirmSubtask,
    bulkBusy,
  };
}
