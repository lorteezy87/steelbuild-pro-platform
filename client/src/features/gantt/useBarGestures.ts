import { fmtDate } from "@/lib/format";
import { useRef, useState, type PointerEvent, type RefObject } from "react";
import { toast } from "sonner";
import { dragPreview, startPreview, type BarGesture } from "./barDrag";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  type GanttTask,
  type TaskList,
} from "./model";
import type { DragPreview, GestureMode } from "./Timeline";

/** How long a click on a bar is ignored after a drag, so dropping a bar does not open it. */
const CLICK_SUPPRESS_MS = 350;

type Options = {
  data: TaskList | undefined;
  editable: boolean;
  progressable: boolean;
  /** Any save in flight, or a cell being edited. */
  blocked: boolean;
  /** Saves are in flight; checked again when the pointer is released. */
  busy: boolean;
  summaryIds: Set<number>;
  dayWidth: number;
  paneWidth: number;
  rangeFirst: string;
  bodyRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  onGrab: () => void;
  /** Progress drag finished: save this percentage through the grid editor. */
  saveProgress: (task: GanttTask, percent: number) => void;
  link: (predecessorId: number, successorId: number) => void;
  shift: (taskId: number, workDays: number) => Promise<void>;
  moveDates: (task: GanttTask, draft: DragPreview) => Promise<void>;
};

/** Drag a Gantt bar to move it, stretch it, set progress or draw a link. */
export function useBarGestures(o: Options) {
  const gestureRef = useRef<BarGesture | null>(null);
  const suppressClickUntil = useRef(0);
  const [preview, setPreview] = useState<DragPreview | null>(null);

  function reset() {
    gestureRef.current = null;
    setPreview(null);
  }

  function begin(
    event: PointerEvent<HTMLElement>,
    task: GanttTask,
    mode: GestureMode
  ) {
    if (
      !(mode === "progress" ? o.progressable : o.editable) ||
      o.blocked ||
      (o.summaryIds.has(task.id) && mode !== "move") ||
      !task.startDate ||
      !task.finishDate ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    const rect = o.bodyRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const draft = startPreview(
      { ...task, startDate: task.startDate, finishDate: task.finishDate },
      mode,
      event.clientX - rect.left,
      event.clientY - rect.top,
      o.summaryIds.has(task.id)
    );
    gestureRef.current = {
      task,
      mode,
      pointerId: event.pointerId,
      initialX: draft.x,
      moved: false,
      preview: draft,
    };
    setPreview(draft);
    o.onGrab();
  }

  /** Scroll the chart when the pointer nears an edge. */
  function autoScroll(event: PointerEvent<HTMLElement>) {
    const node = o.scrollRef.current;
    const box = node?.getBoundingClientRect();
    if (!node || !box) return;
    if (event.clientX > box.right - 30) node.scrollLeft += o.dayWidth;
    else if (event.clientX < box.left + o.paneWidth + 25 && node.scrollLeft > 0)
      node.scrollLeft -= o.dayWidth;
    if (event.clientY > box.bottom - 25) node.scrollTop += ROW_HEIGHT;
    else if (event.clientY < box.top + HEADER_HEIGHT + 25 && node.scrollTop > 0)
      node.scrollTop -= ROW_HEIGHT;
  }

  function linkTarget(event: PointerEvent<HTMLElement>, gesture: BarGesture) {
    if (gesture.mode !== "link") return null;
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-gantt-task]");
    const id = Number(target?.dataset.ganttTask);
    return id && id !== gesture.task.id && !o.summaryIds.has(id) ? id : null;
  }

  function drag(event: PointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    const rect = o.bodyRef.current?.getBoundingClientRect();
    if (
      !gesture ||
      gesture.pointerId !== event.pointerId ||
      !o.data ||
      !rect ||
      !gesture.task.startDate ||
      !gesture.task.finishDate
    )
      return;
    autoScroll(event);
    const current = o.bodyRef.current?.getBoundingClientRect() ?? rect;
    const x = event.clientX - current.left;
    gesture.moved ||= Math.abs(x - gesture.initialX) > 3;
    const draft = dragPreview({
      gesture,
      x,
      y: event.clientY - current.top,
      dayWidth: o.dayWidth,
      rangeFirst: o.rangeFirst,
      tasks: o.data.tasks,
      calendar: o.data.calendar,
      linkTargetId: linkTarget(event, gesture),
    });
    gesture.preview = draft;
    setPreview(draft);
  }

  function end(event: PointerEvent<HTMLElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    reset();
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if (gesture.moved || gesture.preview.changed || gesture.mode !== "move")
      suppressClickUntil.current = Date.now() + CLICK_SUPPRESS_MS;
    if (!(gesture.mode === "progress" ? o.progressable : o.editable) || o.busy)
      return;
    const draft = gesture.preview;
    if (gesture.mode === "progress") {
      if (draft.changed && draft.percentComplete !== undefined)
        o.saveProgress(gesture.task, draft.percentComplete);
    } else if (gesture.mode === "link") {
      if (draft.targetId) o.link(gesture.task.id, draft.targetId);
      else if (gesture.moved)
        toast.message(
          "Drop the end handle onto another detail bar to link tasks."
        );
    } else if (draft.changed && draft.shift)
      void o.shift(gesture.task.id, draft.shift.workDays);
    else if (draft.changed) void o.moveDates(gesture.task, draft);
  }

  function cancel() {
    reset();
    suppressClickUntil.current = Date.now() + CLICK_SUPPRESS_MS;
  }

  return {
    preview,
    reset,
    begin,
    drag,
    end,
    cancel,
    /** True just after a drag, while the bar's own click should be ignored. */
    clickSuppressed: () => Date.now() < suppressClickUntil.current,
  };
}

/** Toast after a bar move or stretch, saying what the scheduler did with it. */
export function reportDateMove(
  draft: DragPreview,
  saved: GanttTask | undefined
) {
  if (saved?.constraintViolated)
    toast.warning(
      "Schedule updated. This task violates its finish constraint; inspect the task dates."
    );
  else if (saved?.startDate && saved.startDate !== draft.start)
    toast.message(
      `Dependencies moved the start to ${fmtDate(saved.startDate)}.`,
      { description: "Automatic scheduling keeps predecessor limits in force." }
    );
  else
    toast.success(
      draft.mode === "resize"
        ? "Duration updated. Schedule recalculated."
        : "Task moved. Schedule recalculated."
    );
}
