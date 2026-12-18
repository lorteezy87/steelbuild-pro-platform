/**
 * Schedule export to MS Project.
 *
 * Writes Microsoft Project's own XML format (MSPDI). MS Project opens it with File > Open and saves it as .mpp
 * from there; there is no open writer for the binary .mpp format itself. What comes across: the WBS outline,
 * durations, dates, milestones, links with type and lag, constraints, percent complete and actual dates,
 * manually scheduled rows, notes, crew/equipment/company assignments as resources, the active baseline, and
 * the job calendar (work days, hours per day, holidays and working Saturdays).
 *
 * MS Project reschedules auto-scheduled tasks from their links when it opens the file. A start the app holds
 * for a reason Project cannot see (a readiness gate, or a link to a task on another job) is written as a
 * Start No Earlier Than constraint on that date, with a note, so the dates match what the app shows.
 */

export type ExportCalendar = {
  hoursPerDay: number;
  /** ISO weekdays that are worked: 1 = Monday … 7 = Sunday. */
  workDays: number[];
  holidays: { date: string; name?: string | null }[];
  /** Exceptions that make an otherwise non-working day a work day. */
  workingDates?: string[];
};
export type ExportTask = {
  id: number;
  parentId: number | null;
  sortOrder: number;
  wbs: string | null;
  name: string;
  description?: string | null;
  kind: string;
  isSummary: boolean;
  schedulingMode: string;
  constraintType: string;
  constraintDate: string | null;
  startDate: string | null;
  finishDate: string | null;
  durationDays: number;
  percentComplete: number;
  actualStart: string | null;
  actualFinish: string | null;
  isCritical?: boolean;
  /** Work days. */
  totalFloat?: number | null;
  datesTbd?: boolean;
  driver?: string | null;
  location?: string | null;
};
export type ExportLink = {
  predecessorId: number;
  successorId: number;
  type: string;
  lagDays: number;
};
export type ExportAssignment = {
  taskId: number;
  /** Resource name as shown in the app (person, crew role, equipment or company). */
  resource: string;
  /** 100 = full time. */
  allocationPct: number;
};
export type MsProjectExportInput = {
  title: string;
  tasks: ExportTask[];
  dependencies: ExportLink[];
  assignments?: ExportAssignment[];
  baseline?: {
    taskId: number;
    startDate: string | null;
    finishDate: string | null;
  }[];
  calendar: ExportCalendar;
  /** YYYY-MM-DD; also used when no task has a date. */
  today: string;
  /** ISO timestamp written as the file's creation date. */
  createdAt?: string;
};

// MSPDI codes.
const LINK_TYPE: Record<string, number> = { FF: 0, FS: 1, SF: 2, SS: 3 };
const CONSTRAINT: Record<string, number> = {
  asap: 0,
  alap: 1,
  mso: 2,
  mfo: 3,
  snet: 4,
  snlt: 5,
  fnet: 6,
  fnlt: 7,
};
const FINISH_CONSTRAINTS = new Set([3, 6, 7]);
/** Duration format 7 = days. */
const DAYS = 7;

const esc = (s: string) =>
  s
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const el = (tag: string, value: string | number | null | undefined) =>
  value === null || value === undefined || value === ""
    ? ""
    : `<${tag}>${typeof value === "number" ? value : esc(value)}</${tag}>`;
const flag = (b: boolean | undefined) => (b ? 1 : 0);

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (minutes: number) =>
  `${pad(Math.floor(minutes / 60))}:${pad(Math.round(minutes % 60))}:00`;
/** Work hours as MSPDI duration text, e.g. PT40H0M0S. */
const duration = (hours: number) => {
  const totalMinutes = Math.max(0, Math.round(hours * 60));
  return `PT${Math.floor(totalMinutes / 60)}H${totalMinutes % 60}M0S`;
};

const dayMs = 86_400_000;
const toUtc = (d: string) =>
  Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isDay = (d: string | null | undefined): d is string =>
  !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);

/**
 * The working day: starts 08:00, an hour's lunch at 12:00 when the day runs past noon.
 * Returns the periods in minutes from midnight.
 */
export function workingTimes(hoursPerDay: number): [number, number][] {
  const minutes = Math.round(Math.min(15, Math.max(1, hoursPerDay || 8)) * 60);
  const start = 8 * 60,
    noon = 12 * 60;
  if (start + minutes <= noon) return [[start, start + minutes]];
  return [
    [start, noon],
    [noon + 60, noon + 60 + (minutes - (noon - start))],
  ];
}

export function makeIsWorkDay(cal: ExportCalendar) {
  const holidays = new Set(cal.holidays.map(h => h.date));
  const working = new Set(cal.workingDates ?? []);
  return (d: string) => {
    if (working.has(d)) return true;
    const wd = new Date(toUtc(d)).getUTCDay() || 7;
    return cal.workDays.includes(wd) && !holidays.has(d);
  };
}

/** Outline order: parents before children, siblings by sort order, as the schedule shows them. */
export function outlineRows(tasks: ExportTask[]) {
  const ids = new Set(tasks.map(t => t.id));
  const children = new Map<number | null, ExportTask[]>();
  for (const t of tasks) {
    const parent =
      t.parentId != null && ids.has(t.parentId) ? t.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), t]);
  }
  for (const list of children.values())
    list.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const ordered: { task: ExportTask; level: number; outline: string }[] = [];
  const seen = new Set<number>();
  const visit = (parent: number | null, level: number, prefix: string) => {
    let n = 0;
    for (const task of children.get(parent) ?? []) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      const outline = prefix ? `${prefix}.${++n}` : String(++n);
      ordered.push({ task, level, outline });
      visit(task.id, level + 1, outline);
    }
  };
  visit(null, 1, "");
  return { ordered, children };
}

/** Write the schedule as MS Project XML. */
export function buildMsProjectXml(input: MsProjectExportInput): string {
  const cal = input.calendar;
  const periods = workingTimes(cal.hoursPerDay);
  const minutesPerDay = periods.reduce((sum, [a, b]) => sum + b - a, 0);
  const hoursPerDay = minutesPerDay / 60;
  const dayStart = clock(periods[0][0]);
  const dayFinish = clock(periods[periods.length - 1][1]);
  const at = (d: string, time: string) => `${d}T${time}`;
  const isWorkDay = makeIsWorkDay(cal);
  const workDaysBetween = (a: string, b: string) => {
    let n = 0;
    for (
      let t = toUtc(a), end = toUtc(b), i = 0;
      t <= end && i < 20000;
      t += dayMs, i++
    )
      if (isWorkDay(fromUtc(t))) n++;
    return n;
  };

  const { ordered, children } = outlineRows(input.tasks);
  const uid = new Map(ordered.map((r, i) => [r.task.id, i + 1]));
  const hasChildren = (id: number) => !!children.get(id)?.length;

  const dates = ordered
    .flatMap(r => [r.task.startDate, r.task.actualStart])
    .filter(isDay)
    .sort();
  const finishes = ordered
    .flatMap(r => [r.task.finishDate, r.task.actualFinish])
    .filter(isDay)
    .sort();
  const projectStart = dates[0] ?? input.today;
  const projectFinish = finishes[finishes.length - 1] ?? projectStart;

  const linksTo = new Map<number, ExportLink[]>();
  for (const l of input.dependencies)
    linksTo.set(l.successorId, [...(linksTo.get(l.successorId) ?? []), l]);
  const baseline = new Map(
    (input.baseline ?? []).map(b => [b.taskId, b] as const)
  );

  // Resources: one per distinct name, in the order first assigned.
  const resources = new Map<string, { uid: number; maxUnits: number }>();
  const assignments: { task: number; resource: number; units: number }[] = [];
  for (const a of input.assignments ?? []) {
    const taskUid = uid.get(a.taskId);
    const name = a.resource.trim().slice(0, 255);
    if (!taskUid || !name || hasChildren(a.taskId)) continue;
    const units = Math.max(0, a.allocationPct) / 100;
    const r = resources.get(name) ?? { uid: resources.size + 1, maxUnits: 1 };
    r.maxUnits = Math.max(r.maxUnits, units);
    resources.set(name, r);
    assignments.push({ task: taskUid, resource: r.uid, units });
  }

  const taskXml = ordered.map(({ task: t, level, outline }, i) => {
    const summary = hasChildren(t.id);
    const milestone = !summary && t.kind === "milestone";
    const manual = !summary && t.schedulingMode === "manual";
    const tbd = !!t.datesTbd || !isDay(t.startDate);
    const notes: string[] = [];
    if (t.description?.trim()) notes.push(t.description.trim());
    if (t.location?.trim()) notes.push(`Location: ${t.location.trim()}`);

    let constraint = CONSTRAINT[t.constraintType] ?? 0;
    let constraintDate = constraint ? t.constraintDate : null;
    if (constraint && !isDay(constraintDate)) constraint = 0;
    // Hold a start that Project would otherwise pull earlier.
    const driver = t.driver ?? "";
    const externalPred =
      driver.startsWith("pred:") && !uid.has(Number(driver.split(":")[1]));
    if (
      !summary &&
      !manual &&
      !tbd &&
      constraint === 0 &&
      !t.actualStart &&
      (driver.startsWith("gate:") || externalPred)
    ) {
      constraint = CONSTRAINT.snet;
      constraintDate = t.startDate;
      notes.push(
        driver.startsWith("gate:")
          ? "SteelBuild Pro: start held by a readiness gate (material, approvals or similar). Exported as Start No Earlier Than."
          : "SteelBuild Pro: start driven by a task on another job. Exported as Start No Earlier Than."
      );
    }
    if (tbd) notes.push("SteelBuild Pro: dates to be determined.");

    const days = milestone ? 0 : Math.max(0, t.durationDays);
    const workHours =
      summary && isDay(t.startDate) && isDay(t.finishDate)
        ? workDaysBetween(t.startDate, t.finishDate) * hoursPerDay
        : days * hoursPerDay;
    const start = tbd ? null : at(t.startDate!, dayStart);
    const finish = tbd
      ? null
      : milestone
        ? start
        : at(isDay(t.finishDate) ? t.finishDate : t.startDate!, dayFinish);
    const pct = Math.round(Math.min(100, Math.max(0, t.percentComplete)));
    const actualStart = isDay(t.actualStart)
      ? at(t.actualStart, dayStart)
      : null;
    const actualFinish =
      isDay(t.actualFinish) && pct >= 100
        ? at(t.actualFinish, milestone ? dayStart : dayFinish)
        : null;

    const links = summary
      ? []
      : (linksTo.get(t.id) ?? []).filter(
          l => uid.has(l.predecessorId) && !hasChildren(l.predecessorId)
        );
    const b = baseline.get(t.id);
    const baselineXml =
      b && isDay(b.startDate) && isDay(b.finishDate)
        ? "<Baseline>" +
          el("Number", 0) +
          el("Start", at(b.startDate, dayStart)) +
          el("Finish", at(b.finishDate, milestone ? dayStart : dayFinish)) +
          el(
            "Duration",
            duration(
              milestone
                ? 0
                : workDaysBetween(b.startDate, b.finishDate) * hoursPerDay
            )
          ) +
          el("DurationFormat", DAYS) +
          "</Baseline>"
        : "";

    return (
      "<Task>" +
      el("UID", i + 1) +
      el("ID", i + 1) +
      el("Name", t.name.slice(0, 255) || "(no name)") +
      el("Active", 1) +
      el("Manual", flag(manual)) +
      // 1 = fixed duration: assigning a crew never changes how long the work takes.
      el("Type", 1) +
      el("IsNull", 0) +
      el("WBS", t.wbs || outline) +
      el("OutlineNumber", outline) +
      el("OutlineLevel", level) +
      el("Priority", 500) +
      el("Start", start) +
      el("Finish", finish) +
      el("Duration", duration(workHours)) +
      (manual && start
        ? el("ManualStart", start) +
          el("ManualFinish", finish) +
          el("ManualDuration", duration(workHours))
        : "") +
      el("DurationFormat", DAYS) +
      el("EffortDriven", 0) +
      el("Estimated", flag(tbd)) +
      el("Milestone", flag(milestone)) +
      el("Summary", flag(summary)) +
      el("Critical", flag(t.isCritical)) +
      el("PercentComplete", summary ? null : pct) +
      el("ActualStart", summary ? null : actualStart) +
      el("ActualFinish", summary ? null : actualFinish) +
      el("ConstraintType", constraint) +
      el("CalendarUID", -1) +
      (constraint && constraintDate
        ? el(
            "ConstraintDate",
            at(
              constraintDate,
              FINISH_CONSTRAINTS.has(constraint) ? dayFinish : dayStart
            )
          )
        : "") +
      el("Notes", notes.join("\n\n")) +
      links
        .map(
          l =>
            "<PredecessorLink>" +
            el("PredecessorUID", uid.get(l.predecessorId)!) +
            el("Type", LINK_TYPE[l.type] ?? 1) +
            el("CrossProject", 0) +
            // Lag is in tenths of a minute.
            el("LinkLag", Math.round(l.lagDays * minutesPerDay * 10)) +
            el("LagFormat", DAYS) +
            "</PredecessorLink>"
        )
        .join("") +
      baselineXml +
      "</Task>"
    );
  });

  const projectSummary =
    "<Task>" +
    el("UID", 0) +
    el("ID", 0) +
    el("Name", input.title) +
    el("Active", 1) +
    el("Manual", 0) +
    el("Type", 1) +
    el("IsNull", 0) +
    el("WBS", "0") +
    el("OutlineNumber", "0") +
    el("OutlineLevel", 0) +
    el("Start", at(projectStart, dayStart)) +
    el("Finish", at(projectFinish, dayFinish)) +
    el("DurationFormat", DAYS) +
    el("Summary", 1) +
    el("ConstraintType", 0) +
    el("CalendarUID", -1) +
    "</Task>";

  const workingTimesXml =
    "<WorkingTimes>" +
    periods
      .map(
        ([a, b]) =>
          `<WorkingTime>${el("FromTime", clock(a))}${el("ToTime", clock(b))}</WorkingTime>`
      )
      .join("") +
    "</WorkingTimes>";
  // MSPDI DayType: 1 = Sunday … 7 = Saturday; the app's ISO weekdays are 1 = Monday … 7 = Sunday.
  const weekDays = [1, 2, 3, 4, 5, 6, 7]
    .map(dayType => {
      const iso = dayType === 1 ? 7 : dayType - 1;
      const works = cal.workDays.includes(iso);
      return (
        "<WeekDay>" +
        el("DayType", dayType) +
        el("DayWorking", flag(works)) +
        (works ? workingTimesXml : "") +
        "</WeekDay>"
      );
    })
    .join("");
  const exceptionDays = [
    ...cal.holidays
      .filter(h => isDay(h.date))
      .map(h => ({ date: h.date, works: false })),
    ...(cal.workingDates ?? [])
      .filter(isDay)
      .map(date => ({ date, works: true })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const exceptions = exceptionDays
    .map(
      e =>
        "<WeekDay>" +
        el("DayType", 0) +
        el("DayWorking", flag(e.works)) +
        `<TimePeriod>${el("FromDate", at(e.date, "00:00:00"))}${el("ToDate", at(e.date, "23:59:00"))}</TimePeriod>` +
        (e.works ? workingTimesXml : "") +
        "</WeekDay>"
    )
    .join("");
  const workDaysPerWeek = cal.workDays.length || 5;

  const resourceXml = [...resources.entries()]
    .map(
      ([name, r]) =>
        "<Resource>" +
        el("UID", r.uid) +
        el("ID", r.uid) +
        el("Name", name) +
        el("Type", 1) +
        el("IsNull", 0) +
        el("MaxUnits", r.maxUnits.toFixed(2)) +
        "</Resource>"
    )
    .join("");
  const assignmentXml = assignments
    .map(
      (a, i) =>
        "<Assignment>" +
        el("UID", i + 1) +
        el("TaskUID", a.task) +
        el("ResourceUID", a.resource) +
        el("Units", a.units.toFixed(2)) +
        "</Assignment>"
    )
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Project xmlns="http://schemas.microsoft.com/project">` +
    el("SaveVersion", 14) +
    el("Name", `${input.title}.xml`) +
    el("Title", input.title) +
    el("Company", null) +
    el(
      "CreationDate",
      (input.createdAt ?? `${input.today}T00:00:00`).slice(0, 19)
    ) +
    el("ScheduleFromStart", 1) +
    el("StartDate", at(projectStart, dayStart)) +
    el("FinishDate", at(projectFinish, dayFinish)) +
    el("CalendarUID", 1) +
    el("DefaultStartTime", dayStart) +
    el("DefaultFinishTime", dayFinish) +
    el("MinutesPerDay", minutesPerDay) +
    el("MinutesPerWeek", minutesPerDay * workDaysPerWeek) +
    el("DaysPerMonth", Math.round((workDaysPerWeek * 52) / 12)) +
    el("DefaultTaskType", 1) +
    el("DurationFormat", DAYS) +
    el("WorkFormat", 2) +
    el("HonorConstraints", 1) +
    el("WeekStartDay", 0) +
    el("CurrentDate", at(input.today, dayStart)) +
    el("NewTasksAreManual", 0) +
    "<Calendars><Calendar>" +
    el("UID", 1) +
    el("Name", "Job calendar") +
    el("IsBaseCalendar", 1) +
    el("BaseCalendarUID", -1) +
    `<WeekDays>${weekDays}${exceptions}</WeekDays>` +
    "</Calendar></Calendars>" +
    `<Tasks>${projectSummary}${taskXml.join("")}</Tasks>` +
    (resourceXml ? `<Resources>${resourceXml}</Resources>` : "") +
    (assignmentXml ? `<Assignments>${assignmentXml}</Assignments>` : "") +
    "</Project>\n"
  );
}
