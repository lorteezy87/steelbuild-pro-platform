import { fmtDate } from "@/lib/format";
import { gateHold } from "@shared/readiness";
import type { WhyContext } from "@shared/scheduleWhy";
import { scheduleFloor } from "./editing";
import { workDayDelta, type TaskList } from "./model";

/** What explains a task's dates, read from the loaded schedule. */
export function whyContextOf(data: TaskList): WhyContext {
  return {
    tasks: new Map(data.tasks.map(t => [t.id, t])),
    records: new Map(data.readiness.records.map(r => [r.id, r])),
    baseline: new Map(data.baseline.map(b => [b.taskId, b])),
    workDays: (a, b) => workDayDelta(a, b, data.calendar),
    fmt: day => fmtDate(day),
  };
}

/** Where the scheduler may put a task: the job start, and whether links or an open gate hold it. */
export function placeOf(
  data: TaskList,
  taskId: number,
  jobStart: string | null | undefined
) {
  const gates = new Set(data.readiness.byTask[taskId]?.recordIds ?? []);
  return {
    floor: scheduleFloor(data.tasks, jobStart),
    held:
      data.dependencies.some(d => d.successorId === taskId) ||
      !!gateHold(data.readiness.records.filter(r => gates.has(r.id))).holdUntil,
  };
}
