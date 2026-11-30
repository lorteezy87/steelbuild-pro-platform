import { round2 } from "./crewHours";

/**
 * The week by worker: one row per person in the register, with the hours they had each day across
 * every job and every way hours get entered (crew hours, daily reports, own timesheet, API).
 */
export type RosterWorker = {
  id: number;
  name: string;
  role: string | null;
  active: boolean;
};
export type RosterEntry = {
  userId: number;
  projectId: number;
  timeCodeId: number | null;
  entryDate: string;
  hours: number;
};
/** Hours on jobs the viewer does not manage: a day total only, with no job and no overtime split. */
export type RosterElsewhere = { userId: number; day: string; hours: number };

export type RosterDay = {
  /** Everything that day: regular, overtime and other jobs. */
  total: number;
  /** Of the total, overtime on the viewer's jobs. */
  overtime: number;
  /** Of the total, hours on jobs the viewer does not manage. */
  elsewhere: number;
};
export type RosterRow = {
  worker: RosterWorker;
  days: RosterDay[];
  regular: number;
  overtime: number;
  elsewhere: number;
  total: number;
  /** The viewer's jobs this person had hours on, most hours first. */
  jobs: { projectId: number; hours: number }[];
};
export type Roster = {
  rows: RosterRow[];
  /** Column totals over the rows given back. */
  days: RosterDay[];
  regular: number;
  overtime: number;
  elsewhere: number;
  total: number;
  withHours: number;
  withoutHours: number;
};

const emptyDay = (): RosterDay => ({ total: 0, overtime: 0, elsewhere: 0 });

export function buildRoster(input: {
  days: string[];
  workers: RosterWorker[];
  entries: RosterEntry[];
  elsewhere: RosterElsewhere[];
  /** The time code that counts as overtime; every other code counts as regular. */
  overtimeId: number | null;
}): Roster {
  const dayIndex = new Map(input.days.map((day, i) => [day, i]));
  const byWorker = new Map<number, RosterRow>();
  for (const worker of input.workers)
    byWorker.set(worker.id, {
      worker,
      days: input.days.map(emptyDay),
      regular: 0,
      overtime: 0,
      elsewhere: 0,
      total: 0,
      jobs: [],
    });
  const jobHours = new Map<number, Map<number, number>>();
  for (const e of input.entries) {
    const row = byWorker.get(e.userId);
    const i = dayIndex.get(e.entryDate);
    if (!row || i === undefined || !e.hours) continue;
    const overtime =
      input.overtimeId !== null && e.timeCodeId === input.overtimeId;
    row.days[i].total += e.hours;
    if (overtime) {
      row.days[i].overtime += e.hours;
      row.overtime += e.hours;
    } else row.regular += e.hours;
    const jobs = jobHours.get(e.userId) ?? new Map<number, number>();
    jobs.set(e.projectId, (jobs.get(e.projectId) ?? 0) + e.hours);
    jobHours.set(e.userId, jobs);
  }
  for (const e of input.elsewhere) {
    const row = byWorker.get(e.userId);
    const i = dayIndex.get(e.day);
    if (!row || i === undefined || !e.hours) continue;
    row.days[i].total += e.hours;
    row.days[i].elsewhere += e.hours;
    row.elsewhere += e.hours;
  }
  const rows = Array.from(byWorker.values()).map(row => ({
    ...row,
    days: row.days.map(d => ({
      total: round2(d.total),
      overtime: round2(d.overtime),
      elsewhere: round2(d.elsewhere),
    })),
    regular: round2(row.regular),
    overtime: round2(row.overtime),
    elsewhere: round2(row.elsewhere),
    total: round2(row.regular + row.overtime + row.elsewhere),
    jobs: Array.from(jobHours.get(row.worker.id) ?? [])
      .map(([projectId, hours]) => ({ projectId, hours: round2(hours) }))
      .sort((a, b) => b.hours - a.hours || a.projectId - b.projectId),
  }));
  rows.sort((a, b) => a.worker.name.localeCompare(b.worker.name));
  return { rows, ...totalsOf(rows, input.days.length) };
}

/** Column totals for a set of rows (the whole roster, or what a filter leaves). */
export function totalsOf(rows: RosterRow[], dayCount: number) {
  const days = Array.from({ length: dayCount }, emptyDay);
  let regular = 0;
  let overtime = 0;
  let elsewhere = 0;
  for (const row of rows) {
    row.days.forEach((d, i) => {
      days[i].total += d.total;
      days[i].overtime += d.overtime;
      days[i].elsewhere += d.elsewhere;
    });
    regular += row.regular;
    overtime += row.overtime;
    elsewhere += row.elsewhere;
  }
  const withHours = rows.filter(r => r.total > 0).length;
  return {
    days: days.map(d => ({
      total: round2(d.total),
      overtime: round2(d.overtime),
      elsewhere: round2(d.elsewhere),
    })),
    regular: round2(regular),
    overtime: round2(overtime),
    elsewhere: round2(elsewhere),
    total: round2(regular + overtime + elsewhere),
    withHours,
    withoutHours: rows.length - withHours,
  };
}
