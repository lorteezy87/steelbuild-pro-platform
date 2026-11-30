import type { Prefs } from "@shared/prefs";
import { addDays, fmtDate } from "@/lib/format";
import {
  durationThrough,
  finishFor,
  isWorkDay,
  nextWorkDay,
  type GanttTask,
  type TaskRow,
  type WorkCalendar,
} from "./model";

export type EditColumn =
  | "name"
  | "durationDays"
  | "startDate"
  | "finishDate"
  | "percentComplete";
export type GridColumn =
  | EditColumn
  | "wbs"
  | "crew"
  | "health"
  | "ready"
  | "preds";
// The columns that are typed into (name, days, start, finish, %) sit together on the left, so entry never needs a sideways scroll.
export const COLUMNS: { key: GridColumn; label: string; width: number }[] = [
  { key: "wbs", label: "WBS", width: 56 },
  { key: "name", label: "Task / sequence", width: 250 },
  { key: "durationDays", label: "Days", width: 58 },
  { key: "startDate", label: "Start", width: 92 },
  { key: "finishDate", label: "Finish", width: 92 },
  { key: "percentComplete", label: "%", width: 56 },
  { key: "preds", label: "Predecessors", width: 120 },
  { key: "ready", label: "Ready", width: 92 },
  { key: "crew", label: "Crew", width: 120 },
  { key: "health", label: "Health", width: 100 },
];
/** Width of the grid up to and including the last typed-in column that is shown: the pane opens this wide. */
export function entryWidth(columns: GridColumn[], fixed: number): number {
  const shown = COLUMNS.filter(c => columns.includes(c.key));
  const last = shown.reduce((n, c, i) => (isEditColumn(c.key) ? i : n), -1);
  return fixed + shown.slice(0, last + 1).reduce((n, c) => n + c.width, 0);
}
export const EDIT_COLUMNS: EditColumn[] = [
  "name",
  "durationDays",
  "startDate",
  "finishDate",
  "percentComplete",
];
export const isEditColumn = (key: GridColumn): key is EditColumn =>
  EDIT_COLUMNS.includes(key as EditColumn);
export function canEditCell(
  column: EditColumn,
  summary: boolean,
  rights: { edit: boolean; progress: boolean }
): boolean {
  if (summary && column !== "name") return false;
  return column === "percentComplete"
    ? rights.edit || rights.progress
    : rights.edit;
}

/** Weeks mean the job's normal working week, not seven calendar days. Exceptions are applied by scheduling. */
export function parseDuration(
  text: string,
  calendar: Pick<WorkCalendar, "workDays">
): number {
  const match = text
    .trim()
    .match(/^(\d+(?:[.,]\d+)?)\s*(d(?:ays?)?|w(?:eeks?)?)?$/i);
  if (!match) throw new Error("Enter a duration such as 5, 5d or 2w.");
  const days =
    Number(match[1].replace(",", ".")) *
    (match[2]?.toLowerCase().startsWith("w") ? calendar.workDays.length : 1);
  if (!Number.isFinite(days) || days < 0 || days > 2000)
    throw new Error("Duration must be between 0 and 2,000 work days.");
  return days;
}
const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
/** No Date.parse: plain days must never shift in the user's time zone. */
export function parseDate(
  text: string,
  format: Prefs["formats"]["dateFormat"],
  year = new Date().getFullYear()
): string {
  const value = text.trim().replace(/,/g, "");
  let y = year,
    m = 0,
    d = 0;
  const iso = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const numeric = value.match(
    /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/
  );
  const named = value.match(
    /^(?:(\d{1,2})\s+([a-z]+)|([a-z]+)\s+(\d{1,2}))(?:\s+(\d{4}))?$/i
  );
  if (iso) [y, m, d] = iso.slice(1).map(Number);
  else if (numeric) {
    const a = Number(numeric[1]),
      b = Number(numeric[2]);
    [m, d] = format === "dmy" ? [b, a] : [a, b];
    if (numeric[3])
      y = Number(numeric[3]) + (numeric[3].length === 2 ? 2000 : 0);
  } else if (named) {
    m = MONTHS.indexOf((named[2] ?? named[3]).toLowerCase().slice(0, 3)) + 1;
    d = Number(named[1] ?? named[4]);
    if (named[5]) y = Number(named[5]);
  }
  const day = new Date(Date.UTC(y, m - 1, d));
  if (
    y < 1900 ||
    y > 9999 ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    day.getUTCFullYear() !== y ||
    day.getUTCMonth() !== m - 1 ||
    day.getUTCDate() !== d
  )
    throw new Error(
      `Enter a valid date (${format === "dmy" ? "DD/MM/YYYY" : format === "iso" ? "YYYY-MM-DD" : "MM/DD/YYYY"}, or Nov 8 2026).`
    );
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function parsePercent(text: string): number {
  const value = text.trim().replace(/\s*%$/, "");
  if (!/^\d+(?:[.,]\d+)?$/.test(value))
    throw new Error("Enter a percentage from 0 to 100.");
  const pct = Number(value.replace(",", "."));
  if (pct > 100) throw new Error("Percent complete must be between 0 and 100.");
  return pct;
}
export function editorValue(task: GanttTask, column: EditColumn): string {
  if (column === "startDate" || column === "finishDate")
    return task[column]
      ? fmtDate(task[column], { year: true })
      : isTbd(task)
        ? "TBD"
        : "";
  return String(task[column]);
}
export type CellPatch = {
  name?: string;
  durationDays?: number;
  startDate?: string;
  finishDate?: string;
  percentComplete?: number;
  constraintType?: string;
  constraintDate?: string;
  datesTbd?: boolean;
};
/** "TBD" typed where a date goes: the dates are not known yet. */
export const isTbdEntry = (text: string) =>
  /^(?:tbd|tba|to be determined)\.?$/i.test(text.trim());
/** The scheduler left this row out because its dates are TBD (a summary row is TBD when everything under it is). */
export const isTbd = (task: Pick<GanttTask, "driver" | "startDate">) =>
  task.driver === "tbd" && !task.startDate;
/** Move a day by a number of work days (negative goes back). 0 returns the day itself. */
export function shiftWorkDays(
  day: string,
  workDays: number,
  calendar: WorkCalendar
): string {
  let current = day;
  for (
    let left = Math.abs(Math.trunc(workDays)), guard = 0;
    left > 0 && guard < 5000;
    guard++
  ) {
    current = addDays(current, workDays > 0 ? 1 : -1);
    if (isWorkDay(current, calendar)) left--;
  }
  return current;
}
/**
 * A date typed into the grid. Besides a written date it takes the shortcuts schedulers use:
 * `t` or `today`, `tom` or `tomorrow`, and `+3` / `-2` to move the cell's current date by work days.
 */
export function parseDateEntry(
  text: string,
  format: Prefs["formats"]["dateFormat"],
  context: { today: string; current: string | null; calendar: WorkCalendar }
): string {
  const value = text.trim().toLowerCase();
  if (value === "t" || value === "today") return context.today;
  if (value === "tom" || value === "tomorrow") return addDays(context.today, 1);
  const relative = value.match(/^([+-])\s*(\d{1,3})\s*d?$/);
  if (relative) {
    if (!context.current)
      throw new Error("There is no date here to move yet. Type a date first.");
    return shiftWorkDays(
      context.current,
      Number(relative[2]) * (relative[1] === "-" ? -1 : 1),
      context.calendar
    );
  }
  return parseDate(text, format, Number(context.today.slice(0, 4)));
}
export function cellPatch(
  task: GanttTask,
  column: EditColumn,
  text: string,
  calendar: WorkCalendar,
  dateFormat: Prefs["formats"]["dateFormat"],
  today?: string
): CellPatch {
  if (column === "name") {
    const name = text.trim();
    if (!name || name.length > 255)
      throw new Error("Task name must contain 1–255 characters.");
    return { name };
  }
  if (column === "percentComplete")
    return { percentComplete: parsePercent(text) };
  if (column === "durationDays") {
    const durationDays = parseDuration(text, calendar);
    if (task.kind === "milestone" && durationDays !== 0)
      throw new Error(
        "A milestone has zero duration. Change its kind in task details first."
      );
    return {
      durationDays,
      ...(task.schedulingMode === "manual" && task.startDate
        ? {
            finishDate:
              task.kind === "milestone"
                ? task.startDate
                : finishFor(task.startDate, durationDays, calendar),
          }
        : {}),
    };
  }
  if (isTbdEntry(text)) {
    if (task.isSummary)
      throw new Error(
        "Mark the tasks under this summary row TBD; the summary follows them."
      );
    if (task.actualStart || task.percentComplete > 0)
      throw new Error("This task has started, so its dates cannot be TBD.");
    return { datesTbd: true };
  }
  // An emptied cell on a TBD task puts it back on the schedule, placed by its links.
  if (task.datesTbd && !text.trim()) return { datesTbd: false };
  const date = today
    ? parseDateEntry(text, dateFormat, {
        today,
        current: task[column],
        calendar,
      })
    : parseDate(text, dateFormat);
  if (column === "startDate") {
    const start = nextWorkDay(date, calendar);
    const off = task.datesTbd ? { datesTbd: false } : {};
    // Match moveDates: manual dates shift; automatic dates are SNET, never a bypass of dependency logic.
    return task.schedulingMode === "manual"
      ? {
          startDate: start,
          finishDate:
            task.kind === "milestone"
              ? start
              : finishFor(start, task.durationDays, calendar),
          ...off,
        }
      : { constraintType: "snet", constraintDate: start, ...off };
  }
  if (!task.startDate)
    throw new Error(
      task.datesTbd
        ? "This task is TBD. Type its start date first."
        : "Set the task start before editing its finish."
    );
  let finish = date;
  for (let i = 0; i < 370 && !isWorkDay(finish, calendar); i++)
    finish = addDays(finish, -1);
  if (finish < task.startDate)
    throw new Error("Finish cannot be before the scheduled start.");
  if (task.kind === "milestone") {
    return task.schedulingMode === "manual"
      ? {
          startDate: nextWorkDay(date, calendar),
          finishDate: nextWorkDay(date, calendar),
        }
      : { constraintType: "snet", constraintDate: nextWorkDay(date, calendar) };
  }
  const durationDays = durationThrough(task.startDate, finish, calendar);
  return {
    durationDays,
    ...(task.schedulingMode === "manual" ? { finishDate: finish } : {}),
  };
}

/** Keep the original WBS order and all ancestors of matches; collapsed ancestors are expanded by the caller. */
export const SCHEDULE_FILTERS = [
  { key: "all", label: "All" },
  { key: "incomplete", label: "Incomplete" },
  { key: "late", label: "Late" },
  { key: "blocked", label: "Blocked" },
  { key: "critical", label: "Critical" },
  { key: "week", label: "This week" },
] as const;
export type ScheduleFilter = (typeof SCHEDULE_FILTERS)[number]["key"];
/** A task that is not finished and is behind: marked delayed, or its finish date has passed. */
export function isLate(task: GanttTask, today?: string): boolean {
  if (task.percentComplete >= 100) return false;
  if (task.scheduleHealth === "delayed") return true;
  return (
    !!today && !!task.finishDate && !isTbd(task) && task.finishDate < today
  );
}
/** An unfinished task with work in the seven days starting today. */
export function inWeek(task: GanttTask, today: string): boolean {
  if (task.percentComplete >= 100 || isTbd(task)) return false;
  if (!task.startDate || !task.finishDate) return false;
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return (
    task.startDate <= end.toISOString().slice(0, 10) && task.finishDate >= today
  );
}
export function filterTaskIds(
  tasks: GanttTask[],
  search: string,
  filter: ScheduleFilter,
  blocked?: (id: number) => boolean,
  today?: string
): Set<number> {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const parents = new Set(tasks.map(t => t.parentId).filter(Boolean));
  const keep = new Set<number>();
  const needle = search.trim().toLocaleLowerCase();
  for (const task of tasks) {
    if (
      needle &&
      !`${task.wbs ?? ""} ${task.name} ${task.location ?? ""}`
        .toLocaleLowerCase()
        .includes(needle)
    )
      continue;
    if (filter === "incomplete" && task.percentComplete >= 100) continue;
    if (filter === "critical" && !task.isCritical) continue;
    if (filter === "blocked" && !blocked?.(task.id)) continue;
    // Late and this-week are about the work itself, so a summary only shows through its detail rows.
    if (
      (filter === "late" || filter === "week") &&
      (task.isSummary || parents.has(task.id))
    )
      continue;
    if (filter === "late" && !isLate(task, today)) continue;
    if (filter === "week" && !(today && inWeek(task, today))) continue;
    let current: GanttTask | undefined = task;
    const seen = new Set<number>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      keep.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
  return keep;
}

export type ScheduleStats = {
  /** Detail rows: tasks and milestones that are not summaries. */
  tasks: number;
  /** Percent complete across detail rows, weighted by work days (a milestone counts as one day). */
  complete: number;
  late: number;
  blocked: number;
  critical: number;
  finish: string | null;
};
/** The numbers in the strip above the schedule. Counts are of unfinished detail rows. */
export function scheduleStats(
  tasks: GanttTask[],
  blocked?: (id: number) => boolean,
  today?: string
): ScheduleStats {
  const parents = new Set(tasks.map(t => t.parentId).filter(Boolean));
  const detail = tasks.filter(t => !t.isSummary && !parents.has(t.id));
  let weight = 0;
  let done = 0;
  let finish: string | null = null;
  for (const task of detail) {
    const w = Math.max(1, task.durationDays || 0);
    weight += w;
    done += (w * Math.min(100, Math.max(0, task.percentComplete))) / 100;
    if (
      !isTbd(task) &&
      task.finishDate &&
      (!finish || task.finishDate > finish)
    )
      finish = task.finishDate;
  }
  const open = detail.filter(t => t.percentComplete < 100);
  return {
    tasks: detail.length,
    complete: weight ? Math.round((done / weight) * 100) : 0,
    late: open.filter(t => isLate(t, today)).length,
    blocked: open.filter(t => blocked?.(t.id)).length,
    critical: open.filter(t => t.isCritical).length,
    finish,
  };
}
/** Selected rows with no selected ancestor: deleting or moving these covers the whole selection. */
export function topSelected(tasks: GanttTask[], ids: Iterable<number>) {
  const chosen = new Set(ids);
  const byId = new Map(tasks.map(t => [t.id, t]));
  return tasks.filter(task => {
    if (!chosen.has(task.id)) return false;
    const seen = new Set<number>([task.id]);
    let parent = task.parentId ? byId.get(task.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      if (chosen.has(parent.id)) return false;
      seen.add(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return true;
  });
}

export type Cell = { taskId: number; column: EditColumn };
export type Navigation = "up" | "down" | "left" | "right" | "tab" | "backtab";
export function navigateCell(
  cell: Cell,
  action: Navigation,
  rows: TaskRow[],
  columns: EditColumn[]
): Cell {
  if (!rows.length || !columns.length) return cell;
  let r = Math.max(
    0,
    rows.findIndex(row => row.task.id === cell.taskId)
  );
  let c = Math.max(0, columns.indexOf(cell.column));
  if (action === "up") r--;
  if (action === "down") r++;
  if (action === "left") c--;
  if (action === "right") c++;
  if (action === "tab" || action === "backtab") {
    const index = Math.max(
      0,
      Math.min(
        rows.length * columns.length - 1,
        r * columns.length + c + (action === "tab" ? 1 : -1)
      )
    );
    r = Math.floor(index / columns.length);
    c = index % columns.length;
  }
  return {
    taskId: rows[Math.max(0, Math.min(rows.length - 1, r))].task.id,
    column: columns[Math.max(0, Math.min(columns.length - 1, c))],
  };
}
export type GridState = {
  active: Cell | null;
  draft: {
    cell: Cell;
    text: string;
    original: GanttTask;
    error: string | null;
    conflict: boolean;
    saving: boolean;
  } | null;
};
export type GridAction =
  | { type: "activate"; cell: Cell }
  | { type: "begin"; cell: Cell; task: GanttTask; text: string }
  | { type: "type"; text: string }
  | { type: "saving" }
  | { type: "failure"; error: string; conflict?: boolean }
  | { type: "rebase"; task: GanttTask }
  | { type: "cancel" }
  | { type: "saved"; next: Cell };
export function gridReducer(state: GridState, action: GridAction): GridState {
  switch (action.type) {
    case "activate":
      return state.draft ? state : { ...state, active: action.cell };
    case "begin":
      return state.draft
        ? state
        : {
            active: action.cell,
            draft: {
              cell: action.cell,
              text: action.text,
              original: action.task,
              error: null,
              saving: false,
              conflict: false,
            },
          };
    case "type":
      return state.draft && !state.draft.saving
        ? {
            ...state,
            draft: { ...state.draft, text: action.text, error: null },
          }
        : state;
    case "saving":
      return state.draft
        ? { ...state, draft: { ...state.draft, saving: true, error: null } }
        : state;
    case "failure":
      return state.draft
        ? {
            ...state,
            draft: {
              ...state.draft,
              saving: false,
              error: action.error,
              conflict: !!action.conflict,
            },
          }
        : state;
    case "rebase":
      return state.draft
        ? {
            ...state,
            draft: {
              ...state.draft,
              original: action.task,
              saving: false,
              error: null,
              conflict: false,
            },
          }
        : state;
    case "cancel":
      return state.draft?.saving ? state : { ...state, draft: null };
    case "saved":
      return { active: action.next, draft: null };
  }
}
/** Guard only the edited value and fields explicitly written by its scheduling patch. */
export function cellExpectation(
  task: GanttTask,
  column: EditColumn,
  patch: CellPatch
) {
  const expect: Partial<Pick<GanttTask, EditColumn>> = {};
  for (const key of EDIT_COLUMNS)
    if (key === column || patch[key] !== undefined) {
      Object.assign(expect, { [key]: task[key] });
    }
  return expect;
}
export function rowMoveTarget(
  tasks: GanttTask[],
  task: GanttTask,
  action: "up" | "down" | "indent" | "outdent"
) {
  const siblings = tasks
    .filter(t => t.parentId === task.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const index = siblings.findIndex(t => t.id === task.id);
  if (action === "up" && index > 0)
    return { parentId: task.parentId, beforeId: siblings[index - 1].id };
  if (action === "down" && index < siblings.length - 1)
    return {
      parentId: task.parentId,
      beforeId: siblings[index + 2]?.id ?? null,
    };
  if (action === "indent" && index > 0)
    return { parentId: siblings[index - 1].id, beforeId: null };
  if (action === "outdent" && task.parentId) {
    const parent = tasks.find(t => t.id === task.parentId);
    if (!parent) return null;
    const uncles = tasks
      .filter(t => t.parentId === parent.parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    return {
      parentId: parent.parentId,
      beforeId:
        uncles[uncles.findIndex(t => t.id === parent.id) + 1]?.id ?? null,
    };
  }
  return null;
}

/** One line of quick entry: "Erect Building A, 5d, 12/1". Commas or tabs (a row pasted from a spreadsheet) separate the parts. */
export type QuickTask = {
  name: string;
  kind: "task" | "milestone";
  durationDays?: number;
  startDate?: string;
  datesTbd?: boolean;
};
export function parseQuickTask(
  line: string,
  calendar: WorkCalendar,
  format: Prefs["formats"]["dateFormat"],
  today: string
): QuickTask {
  const parts = (line.includes("\t") ? line.split("\t") : line.split(",")).map(
    part => part.trim()
  );
  // Name first; a name may itself contain commas, so only trailing parts that read as a duration or a date are taken off.
  let startDate: string | undefined,
    durationDays: number | undefined,
    datesTbd = false;
  const taken: string[] = [];
  const isDate = (part: string) => {
    try {
      parseDateEntry(part, format, { today, current: null, calendar });
      return true;
    } catch {
      return false;
    }
  };
  while (parts.length > 1 && taken.length < 2) {
    const last = parts[parts.length - 1];
    if (!last) {
      parts.pop();
      continue;
    }
    let read = false;
    if (
      durationDays === undefined &&
      /^\d+(?:[.,]\d+)?\s*(?:d(?:ays?)?|w(?:eeks?)?)?$/i.test(last) &&
      (/[dw]/i.test(last) ||
        startDate !== undefined ||
        parts.length === 2 ||
        isDate(parts[parts.length - 2]))
    ) {
      try {
        durationDays = parseDuration(last, calendar);
        read = true;
      } catch {
        /* not a duration */
      }
    }
    if (!read && startDate === undefined && !datesTbd && isTbdEntry(last)) {
      datesTbd = true;
      read = true;
    }
    if (!read && startDate === undefined && !datesTbd) {
      try {
        startDate = nextWorkDay(
          parseDateEntry(last, format, { today, current: null, calendar }),
          calendar
        );
        read = true;
      } catch {
        /* not a date */
      }
    }
    if (!read) break;
    taken.push(parts.pop()!);
  }
  let name = parts.join(", ").trim();
  const milestone =
    /^(?:ms|milestone)\s*[:\-]\s*/i.test(name) || durationDays === 0;
  name = name.replace(/^(?:ms|milestone)\s*[:\-]\s*/i, "").trim();
  if (!name) throw new Error("Type a task name first.");
  if (name.length > 255)
    throw new Error("A task name can hold 255 characters.");
  return {
    name,
    kind: milestone ? "milestone" : "task",
    ...(milestone ? {} : durationDays !== undefined ? { durationDays } : {}),
    ...(startDate ? { startDate } : {}),
    ...(datesTbd ? { datesTbd: true } : {}),
  };
}
/** Several lines at once (a pasted list). Blank lines are skipped; the first bad line stops the whole paste. */
export function parseQuickTasks(
  text: string,
  calendar: WorkCalendar,
  format: Prefs["formats"]["dateFormat"],
  today: string
): QuickTask[] {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ""))
    .filter(line => line.trim());
  if (lines.length > 100) throw new Error("Paste up to 100 tasks at a time.");
  return lines.map((line, i) => {
    try {
      return parseQuickTask(line, calendar, format, today);
    } catch (error) {
      throw new Error(`Line ${i + 1}: ${(error as Error).message}`);
    }
  });
}
