/**
 * What a typed or dragged date writes to a task, shared by the grid, the task panel, the bar drag and the API
 * so the same date typed in any of them lands the same way.
 *
 * The scheduler reads dates from four places, in this order of strength: actual dates, a constraint, links and
 * gates, then the job start. A new date has to be written where the task's date comes from now, or the
 * scheduler puts the old one back.
 */
export type DateTask = {
  kind: string;
  schedulingMode: string;
  constraintType: string;
  constraintDate: string | null;
  startDate: string | null;
  finishDate: string | null;
  durationDays: number;
  percentComplete: number;
  actualStart: string | null;
  actualFinish: string | null;
  datesTbd?: boolean | null;
};
export type DatePatch = {
  startDate?: string;
  finishDate?: string;
  durationDays?: number;
  constraintType?: string;
  constraintDate?: string;
  datesTbd?: boolean;
  actualStart?: string | null;
  actualFinish?: string;
  status?: string;
};
export type DateContext = {
  today: string;
  /** Nothing starts before this unless its own date says so: the job start, or the earliest task without one. */
  floor?: string | null;
  /** Links or an open readiness gate place this task, so a date cannot jump ahead of them. */
  held?: boolean;
  nextWorkDay: (day: string) => string;
  /** Step n work days (negative goes back). */
  addWorkDays: (day: string, n: number) => string;
  /** Work days from a through b, both counted. */
  workDaysThrough: (a: string, b: string) => number;
};

const span = (durationDays: number) => Math.max(1, Math.ceil(durationDays));
const finishOf = (
  task: Pick<DateTask, "kind">,
  start: string,
  durationDays: number,
  c: DateContext
) =>
  task.kind === "milestone"
    ? start
    : c.addWorkDays(start, span(durationDays) - 1);

/** Every field a date edit can touch, as it stands: what undo puts back. */
export function dateFields(task: DateTask & { status: string }) {
  return {
    constraintType: task.constraintType,
    constraintDate: task.constraintDate,
    durationDays: task.durationDays,
    datesTbd: !!task.datesTbd,
    actualStart: task.actualStart,
    actualFinish: task.actualFinish,
    status: task.status,
    ...(task.schedulingMode === "manual"
      ? { startDate: task.startDate, finishDate: task.finishDate }
      : {}),
  };
}

export function startEdit(
  task: DateTask,
  day: string,
  c: DateContext
): DatePatch {
  const start = c.nextWorkDay(day);
  const off = task.datesTbd ? { datesTbd: false } : {};
  if (task.schedulingMode === "manual")
    return {
      startDate: start,
      finishDate: finishOf(task, start, task.durationDays, c),
      ...off,
    };
  const done = task.percentComplete >= 100;
  // The day as typed is judged against today, so a weekend rolled forward to Monday is not called the future.
  const future = day > c.today;
  if (task.actualStart || task.percentComplete > 0) {
    if (!future) {
      const finish = finishOf(task, start, task.durationDays, c);
      return {
        actualStart: start,
        ...(done && task.actualFinish && task.actualFinish < start
          ? { actualFinish: finish }
          : {}),
        // A later Start-No-Earlier-Than left from the plan would only flag the real start as a violation.
        ...(task.constraintType === "snet" &&
        task.constraintDate &&
        task.constraintDate > start
          ? { constraintDate: start }
          : {}),
        ...off,
      };
    }
    if (task.percentComplete > 0)
      throw new Error(
        `This task is ${Math.round(task.percentComplete)}% complete, so its start cannot be in the future. Set % to 0 first, or enter the day it started.`
      );
  }
  // Marked started with no progress, and now planned for later: it has not started after all.
  const reset = task.actualStart
    ? { actualStart: null, status: "not_started" }
    : {};
  const early = !!c.floor && start < c.floor;
  const pinned = task.constraintType === "mso" && !!c.held;
  return {
    constraintType: pinned || (early && !c.held) ? "mso" : "snet",
    constraintDate: start,
    ...reset,
    ...off,
  };
}

export function durationEdit(
  task: DateTask,
  durationDays: number,
  c: DateContext
): DatePatch {
  const finish = task.startDate
    ? finishOf(task, task.startDate, durationDays, c)
    : null;
  if (task.schedulingMode === "manual")
    return { durationDays, ...(finish ? { finishDate: finish } : {}) };
  if (task.percentComplete >= 100 && task.actualFinish && finish) {
    if (finish > c.today)
      throw new Error(
        "This task is complete, so it cannot finish in the future. Lower its % first."
      );
    return { durationDays, actualFinish: finish };
  }
  return { durationDays };
}

export function finishEdit(
  task: DateTask,
  day: string,
  c: DateContext
): DatePatch {
  if (task.kind === "milestone") return startEdit(task, day, c);
  const rolled = c.nextWorkDay(day);
  const finish = rolled === day ? day : c.addWorkDays(rolled, -1);
  // No dates yet: the finish and the duration give the start.
  if (!task.startDate)
    return startEdit(
      task,
      c.addWorkDays(finish, 1 - span(task.durationDays)),
      c
    );
  if (finish < task.startDate)
    throw new Error(
      "Finish cannot be before the scheduled start. Change Start first."
    );
  const durationDays = c.workDaysThrough(task.startDate, finish);
  if (task.schedulingMode === "manual")
    return { durationDays, finishDate: finish };
  if (task.percentComplete >= 100) {
    if (finish > c.today)
      throw new Error(
        "This task is complete, so it cannot finish in the future. Lower its % first."
      );
    return { durationDays, actualFinish: finish };
  }
  // Must-Finish-On places the bar from its finish, so the finish is what moves.
  if (task.constraintType === "mfo" && !task.actualStart)
    return { constraintType: "mfo", constraintDate: finish };
  return { durationDays };
}
