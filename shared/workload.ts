/**
 * Person workload: who carries how many hours on which day, and where that is more than they have.
 *
 * Rules (see docs/CREWS.md):
 * - A crew line on a task gives every current member the line's allocation %.
 * - One person counts once per task. If they are on a task directly and through one or more crews,
 *   the highest of those allocations is used, never the sum.
 * - Effort-driven tasks (effort hours > 0) split the remaining effort across everyone on the task in
 *   proportion to allocation. Unnamed crew-role lines take their share too. Companies and equipment
 *   carry no crew effort.
 * - Other tasks take allocation % of the person's own working hours on each day.
 * - A person works a task only on days that are working days on both the job calendar and their
 *   own calendar. Effort-driven hours are spread over those shared days, so no effort is lost.
 * - Over-allocation is judged per day, not per week: two tasks back to back in one week are fine,
 *   two tasks on the same day at 100% each are not.
 */

export type DayCalendar = {
  hoursPerDay: number;
  isWorkDay(date: string): boolean;
};

export type WorkloadAssignment = {
  userId: number | null;
  jobRoleId: number | null;
  equipmentId: number | null;
  companyId?: number | null;
  crewId?: number | null;
  allocationPct: number;
};

export type WorkloadTask = {
  id: number;
  name: string;
  projectId: number;
  projectCode: string | null;
  startDate: string;
  finishDate: string;
  effortHours: number;
  percentComplete: number;
  calendar: DayCalendar;
  assignments: WorkloadAssignment[];
};

export type WorkloadPerson = {
  userId: number;
  calendar: DayCalendar;
};

export type CrewInfo = { id: number; name: string; memberIds: number[] };

/** How a person came to be on a task. */
export type Via = { direct: boolean; crewIds: number[] };

export type PersonOnTask = { userId: number; pct: number; via: Via };

/**
 * One task's people after crews are expanded and duplicates removed, plus the effort units
 * (1 = one person full time) used to split effort.
 */
export function expandAssignments(
  assignments: WorkloadAssignment[],
  crewMembers: (crewId: number) => number[]
): { people: PersonOnTask[]; units: number } {
  const byUser = new Map<number, PersonOnTask>();
  const add = (userId: number, pct: number, crewId: number | null) => {
    const hit = byUser.get(userId);
    if (!hit) {
      byUser.set(userId, {
        userId,
        pct,
        via: {
          direct: crewId == null,
          crewIds: crewId == null ? [] : [crewId],
        },
      });
      return;
    }
    hit.pct = Math.max(hit.pct, pct);
    if (crewId == null) hit.via.direct = true;
    else if (!hit.via.crewIds.includes(crewId)) hit.via.crewIds.push(crewId);
  };
  let roleUnits = 0;
  for (const a of assignments) {
    if (a.companyId) continue;
    if (a.crewId) {
      for (const u of crewMembers(a.crewId)) add(u, a.allocationPct, a.crewId);
    } else if (a.userId) {
      add(a.userId, a.allocationPct, null);
    } else if (a.jobRoleId && !a.equipmentId) {
      roleUnits += a.allocationPct / 100;
    }
  }
  const people = Array.from(byUser.values());
  const units = people.reduce((n, p) => n + p.pct / 100, 0) + roleUnits;
  return { people, units };
}

export type TaskLoad = {
  taskId: number;
  name: string;
  projectId: number;
  projectCode: string | null;
  via: Via;
  pct: number;
  /** Hours on each day of the range. */
  daily: number[];
};

export type Conflict = {
  from: string;
  to: string;
  /** Highest allocated hours on one day in the range, and that day's capacity. */
  peakHours: number;
  peakCapacity: number;
  /** Tasks that carry hours inside the range, with their hours there. */
  tasks: {
    taskId: number;
    name: string;
    projectId: number;
    projectCode: string | null;
    via: Via;
    hours: number;
  }[];
};

export type PersonLoad = {
  userId: number;
  capacity: number[];
  allocated: number[];
  tasks: TaskLoad[];
  conflicts: Conflict[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const EPS = 0.01;

/**
 * Daily load per person over `days` (consecutive dates, YYYY-MM-DD). People without a row in
 * `people` are skipped: they are inactive or filtered out.
 */
export function personLoads(opts: {
  days: string[];
  tasks: WorkloadTask[];
  people: WorkloadPerson[];
  crews: CrewInfo[];
}): Map<number, PersonLoad> {
  const { days } = opts;
  const crewMembers = new Map(opts.crews.map(c => [c.id, c.memberIds]));
  const out = new Map<number, PersonLoad>();
  const personCal = new Map<number, DayCalendar>();
  for (const p of opts.people) {
    personCal.set(p.userId, p.calendar);
    out.set(p.userId, {
      userId: p.userId,
      capacity: days.map(d =>
        p.calendar.isWorkDay(d) ? p.calendar.hoursPerDay : 0
      ),
      allocated: days.map(() => 0),
      tasks: [],
      conflicts: [],
    });
  }
  if (!days.length) return out;
  const first = days[0];
  const last = days[days.length - 1];

  for (const t of opts.tasks) {
    if (t.finishDate < first || t.startDate > last) continue;
    const { people, units } = expandAssignments(
      t.assignments,
      id => crewMembers.get(id) ?? []
    );
    if (!people.length) continue;
    const remaining = 1 - Math.min(100, Math.max(0, t.percentComplete)) / 100;
    for (const p of people) {
      const load = out.get(p.userId);
      const cal = personCal.get(p.userId);
      if (!load || !cal) continue;
      const daily = days.map(() => 0);
      if (t.effortHours > 0) {
        const total =
          t.effortHours * remaining * (p.pct / 100 / Math.max(units, 0.01));
        const shared = workDays(
          t.startDate,
          t.finishDate,
          d => t.calendar.isWorkDay(d) && cal.isWorkDay(d)
        );
        // No day both the job and the person work: keep the hours on the job's days so the
        // conflict still shows ("no capacity") instead of vanishing.
        const spread = shared.length
          ? shared
          : workDays(t.startDate, t.finishDate, d => t.calendar.isWorkDay(d));
        const perDay = spread.length ? total / spread.length : 0;
        const inSpread = new Set(spread);
        days.forEach((d, i) => {
          if (inSpread.has(d)) daily[i] = perDay;
        });
      } else {
        const perDay = cal.hoursPerDay * (p.pct / 100);
        days.forEach((d, i) => {
          if (
            d >= t.startDate &&
            d <= t.finishDate &&
            t.calendar.isWorkDay(d) &&
            cal.isWorkDay(d)
          )
            daily[i] = perDay;
        });
      }
      if (!daily.some(h => h > 0)) continue;
      daily.forEach((h, i) => (load.allocated[i] += h));
      load.tasks.push({
        taskId: t.id,
        name: t.name,
        projectId: t.projectId,
        projectCode: t.projectCode,
        via: p.via,
        pct: p.pct,
        daily: daily.map(round2),
      });
    }
  }

  for (const load of Array.from(out.values())) {
    load.allocated = load.allocated.map(round2);
    load.conflicts = conflictsFor(days, load);
  }
  return out;
}

/** Inclusive list of dates from a to b that pass `keep`. */
function workDays(a: string, b: string, keep: (d: string) => boolean) {
  const outDays: string[] = [];
  for (let d = a; d <= b; d = nextDay(d)) if (keep(d)) outDays.push(d);
  return outDays;
}

export function nextDay(d: string): string {
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return new Date(t + 86_400_000).toISOString().slice(0, 10);
}

export function isOverloaded(hours: number, capacity: number) {
  return hours > capacity + EPS;
}

/**
 * Over-allocated days grouped into ranges. Days with no hours and no capacity (a weekend between
 * two overloaded weeks) do not break a range; any other day under capacity does.
 */
function conflictsFor(days: string[], load: PersonLoad): Conflict[] {
  const ranges: { start: number; end: number }[] = [];
  let open: { start: number; end: number } | null = null;
  days.forEach((_, i) => {
    const h = load.allocated[i];
    const c = load.capacity[i];
    if (isOverloaded(h, c)) {
      if (open) open.end = i;
      else open = { start: i, end: i };
    } else if (open && !(h === 0 && c === 0)) {
      ranges.push(open);
      open = null;
    }
  });
  if (open) ranges.push(open);
  return ranges.map(({ start, end }) => {
    let peak = start;
    for (let i = start; i <= end; i++)
      if (
        load.allocated[i] - load.capacity[i] >
        load.allocated[peak] - load.capacity[peak]
      )
        peak = i;
    const tasks = load.tasks
      .map(t => {
        let hours = 0;
        for (let i = start; i <= end; i++) hours += t.daily[i];
        return {
          taskId: t.taskId,
          name: t.name,
          projectId: t.projectId,
          projectCode: t.projectCode,
          via: t.via,
          hours: round2(hours),
        };
      })
      .filter(t => t.hours > 0)
      .sort((a, b) => b.hours - a.hours);
    return {
      from: days[start],
      to: days[end],
      peakHours: load.allocated[peak],
      peakCapacity: load.capacity[peak],
      tasks,
    };
  });
}

/** Sum a daily series into weeks of 7 days starting at index 0. */
export function byWeek(daily: number[], weeks: number): number[] {
  return Array.from({ length: weeks }, (_, w) =>
    round2(daily.slice(w * 7, w * 7 + 7).reduce((n, h) => n + h, 0))
  );
}
