import { addCalendarDays, type WorkCalendar } from "../../engine/calendar";
import { bucketOf } from "./aggregation";

export type TonsSequence = {
  projectId: number;
  kind: string;
  isSummary: boolean;
  startDate: string | null;
  finishDate: string | null;
  plannedTons: number;
};
export type TonsProgress = {
  projectId: number;
  reportDate: string;
  tons: number;
  status: string;
};
export type WeeklyTons = {
  projectId: number;
  week: string;
  plannedTons: number;
  actualTons: number | null;
  cumulativePlanned: number;
  cumulativeActual: number | null;
};

/** Same work-day distribution, approved-progress policy and future-actual convention
 * as dashboard.tonsCurve, but retaining per-job weekly increments for reports.
 * Inputs must already be restricted to visible jobs; no lifetime task actuals are used.
 */
export function deriveWeeklyTons(
  sequences: TonsSequence[],
  progress: TonsProgress[],
  calendars: ReadonlyMap<number, WorkCalendar>,
  today: string
): WeeklyTons[] {
  const jobs = new Map<
    number,
    { planned: Map<string, number>; actual: Map<string, number> }
  >();
  const job = (id: number) => {
    if (!jobs.has(id)) jobs.set(id, { planned: new Map(), actual: new Map() });
    return jobs.get(id)!;
  };
  const add = (map: Map<string, number>, week: string, tons: number) =>
    map.set(week, (map.get(week) ?? 0) + tons);
  for (const seq of sequences) {
    const cal = calendars.get(seq.projectId);
    if (
      !cal ||
      seq.kind !== "sequence" ||
      seq.isSummary ||
      !seq.startDate ||
      !seq.finishDate ||
      !bucketOf(seq.startDate, "day") ||
      !bucketOf(seq.finishDate, "day") ||
      seq.finishDate < seq.startDate ||
      !Number.isFinite(seq.plannedTons) ||
      seq.plannedTons <= 0
    )
      continue;
    const days = Math.max(
      1,
      cal.workDaysBetween(seq.startDate, seq.finishDate)
    );
    const perDay = seq.plannedTons / days;
    let cur = cal.nextWorkDay(seq.startDate);
    for (let i = 0; i < days && cur <= seq.finishDate; i++) {
      add(job(seq.projectId).planned, bucketOf(cur, "week")!, perDay);
      cur = cal.addWorkDays(cur, 1);
    }
  }
  for (const p of progress) {
    const week = bucketOf(p.reportDate, "week");
    // Submitted reports are not posted; the existing tonsCurve accepts approved only.
    if (
      p.status !== "approved" ||
      !week ||
      !Number.isFinite(p.tons) ||
      !calendars.has(p.projectId)
    )
      continue;
    add(job(p.projectId).actual, week, p.tons);
  }
  const out: WeeklyTons[] = [];
  const thisWeek = bucketOf(today, "week")!;
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  for (const [projectId, { planned, actual }] of jobs) {
    const weeks = [...new Set([...planned.keys(), ...actual.keys()])].sort();
    let cp = 0,
      ca = 0;
    for (
      let week = weeks[0];
      week && week <= weeks[weeks.length - 1];
      week = addCalendarDays(week, 7)
    ) {
      const p = planned.get(week) ?? 0,
        a = actual.get(week) ?? 0;
      cp += p;
      ca += a;
      out.push({
        projectId,
        week,
        plannedTons: round(p),
        actualTons: week <= thisWeek ? round(a) : null,
        cumulativePlanned: round(cp),
        cumulativeActual: week <= thisWeek ? round(ca) : null,
      });
    }
  }
  return out.sort(
    (a, b) => a.projectId - b.projectId || a.week.localeCompare(b.week)
  );
}
