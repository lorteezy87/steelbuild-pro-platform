import { addDays, diffDays } from "@/lib/format";
import {
  durationThrough,
  finishFor,
  nextWorkDay,
  shiftPreview,
  workDayDelta,
  type GanttTask,
  type WorkCalendar,
} from "./model";
import type { DragPreview, GestureMode } from "./Timeline";

/** One bar drag in progress: the task as it was when the pointer went down, and the live preview. */
export type BarGesture = {
  task: GanttTask;
  mode: GestureMode;
  pointerId: number;
  initialX: number;
  moved: boolean;
  preview: DragPreview;
};

/** The preview shown the moment a bar is grabbed, before the pointer moves. */
export function startPreview(
  task: GanttTask & { startDate: string; finishDate: string },
  mode: GestureMode,
  x: number,
  y: number,
  isSummary: boolean
): DragPreview {
  return {
    taskId: task.id,
    mode,
    start: task.startDate,
    finish: task.finishDate,
    duration: task.durationDays,
    x,
    y,
    targetId: null,
    changed: false,
    percentComplete: task.percentComplete,
    shift: isSummary ? { dates: new Map(), workDays: 0 } : undefined,
  };
}

/**
 * The next preview for a pointer at (x, y) in timeline pixels. Pure: the caller supplies the
 * link target under the pointer, so this never touches the page.
 */
export function dragPreview(input: {
  gesture: BarGesture;
  x: number;
  y: number;
  dayWidth: number;
  rangeFirst: string;
  tasks: GanttTask[];
  calendar: WorkCalendar;
  /** Detail bar under the pointer (link mode), already excluding the dragged task and summaries. */
  linkTargetId: number | null;
}): DragPreview {
  const { gesture, x, y, dayWidth, calendar } = input;
  const task = gesture.task;
  const start = task.startDate!;
  const finish = task.finishDate!;
  const delta = Math.round((x - gesture.initialX) / dayWidth);
  const draft = { ...gesture.preview, x, y, changed: delta !== 0 };
  if (gesture.mode === "progress") {
    const startX = diffDays(input.rangeFirst, start) * dayWidth;
    const width = Math.max(8, (diffDays(start, finish) + 1) * dayWidth);
    draft.percentComplete = Math.max(
      0,
      Math.min(100, Math.round(((x - startX) / width) * 100))
    );
    draft.changed = draft.percentComplete !== Math.round(task.percentComplete);
  } else if (gesture.mode === "link") {
    draft.targetId = input.linkTargetId;
    draft.changed = gesture.moved;
  } else if (gesture.mode === "move" && draft.shift) {
    // Summary / sequence bar: shift every detail task by whole work days.
    const n = workDayDelta(start, addDays(start, delta), calendar);
    if (n !== draft.shift.workDays || (n !== 0 && !draft.shift.dates.size)) {
      const dates = shiftPreview(input.tasks, task.id, n, calendar);
      const own = dates.get(task.id);
      dates.delete(task.id);
      draft.start = own?.start ?? start;
      draft.finish = own?.finish ?? finish;
      draft.shift = { dates, workDays: n };
    }
    draft.duration = task.durationDays;
    draft.changed = n !== 0;
  } else if (gesture.mode === "move") {
    draft.start = nextWorkDay(addDays(start, delta), calendar);
    draft.finish =
      task.kind === "milestone"
        ? draft.start
        : finishFor(draft.start, task.durationDays, calendar);
  } else {
    draft.duration = durationThrough(start, addDays(finish, delta), calendar);
    draft.finish = finishFor(start, draft.duration, calendar);
    draft.changed = draft.duration !== task.durationDays;
  }
  return draft;
}
