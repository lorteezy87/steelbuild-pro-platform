import { eq } from "drizzle-orm";
import { taskDependencies, tasks } from "../../../drizzle/schema";
import {
  durationEdit,
  finishEdit,
  startEdit,
  type DateContext,
  type DatePatch,
} from "@shared/taskDates";
import { gateHold } from "@shared/readiness";
import { loadReadiness } from "../../services/readiness";
import { getCalendar } from "../../services/calendars";
import type { ReportTx } from "../../services/dailyPosting";
import { bad, getProjectOr404 } from "../_util";

/** What the scheduler knows that a date edit has to respect: the job calendar, the job start, links and open gates. */
export async function dateContextFor(
  tx: ReportTx,
  task: { id: number; projectId: number },
  today: string
): Promise<DateContext> {
  const project = await getProjectOr404(task.projectId);
  const cal = await getCalendar(project.calendarId);
  const links = await tx
    .select({ id: taskDependencies.id })
    .from(taskDependencies)
    .where(eq(taskDependencies.successorId, task.id))
    .limit(1);
  const held =
    links.length > 0 ||
    !!gateHold(
      (await loadReadiness(tx, task.projectId)).byTask.get(task.id) ?? []
    ).holdUntil;
  let floor = project.startDate ?? null;
  if (!floor) {
    const rows = await tx
      .select({ startDate: tasks.startDate })
      .from(tasks)
      .where(eq(tasks.projectId, task.projectId));
    floor =
      rows
        .map(r => r.startDate)
        .filter((d): d is string => !!d)
        .sort()[0] ?? null;
  }
  return {
    today,
    floor,
    held,
    nextWorkDay: day => cal.nextWorkDay(day),
    addWorkDays: (day, n) => cal.addWorkDays(day, n),
    workDaysThrough: (a, b) => Math.max(1, cal.workDaysBetween(a, b)),
  };
}

/** A rule the edit breaks is the caller's to fix, so it goes back as a plain refusal. */
export function orBad<T>(edit: () => T): T {
  try {
    return edit();
  } catch (error) {
    bad(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Turn plain start, finish and duration values into what the scheduler reads. Without this a start sent for an
 * automatic task is stored and then overwritten by the recalculation, so the date looks accepted and never moves.
 * A constraint or an actual date sent in the same edit is the caller's own choice and is left alone.
 */
export async function plainDateEdit(
  tx: ReportTx,
  current: typeof tasks.$inferSelect,
  set: Record<string, unknown>,
  today: string
) {
  const task = {
    ...current,
    schedulingMode: String(set.schedulingMode ?? current.schedulingMode),
    kind: String(set.kind ?? current.kind),
    percentComplete: Number(set.percentComplete ?? current.percentComplete),
  };
  const manual = task.schedulingMode === "manual";
  const explicit =
    set.constraintType !== undefined ||
    set.constraintDate !== undefined ||
    set.actualStart !== undefined ||
    set.actualFinish !== undefined;
  const changed = (key: "startDate" | "finishDate" | "durationDays") =>
    set[key] != null && set[key] !== current[key];
  const start = changed("startDate") ? String(set.startDate) : null;
  const finish = changed("finishDate") ? String(set.finishDate) : null;
  const duration = changed("durationDays") ? Number(set.durationDays) : null;
  if (current.isSummary) {
    if (start || finish)
      bad(
        "Summary dates roll up from the tasks under it. Change those tasks, or shift the whole group."
      );
    return;
  }
  // Manual rows keep both dates as sent; one alone brings the other with it.
  if (explicit || (manual && start && finish)) return;
  if (!start && !finish && duration == null) {
    if (!manual && set.startDate === null && current.startDate) {
      delete set.startDate;
      set.constraintType = "asap";
    }
    return;
  }
  const c = await dateContextFor(tx, current, today);
  const patch: DatePatch = {};
  if (start) {
    if (duration != null) task.durationDays = duration;
    Object.assign(
      patch,
      orBad(() => startEdit(task, start, c))
    );
    task.startDate =
      patch.startDate ?? patch.actualStart ?? patch.constraintDate ?? start;
  }
  if (duration != null)
    Object.assign(
      patch,
      orBad(() => durationEdit(task, duration, c))
    );
  else if (finish)
    Object.assign(
      patch,
      orBad(() => finishEdit(task, finish, c))
    );
  if (!manual) {
    delete set.startDate;
    delete set.finishDate;
  }
  Object.assign(set, patch);
}
