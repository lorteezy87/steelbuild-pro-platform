/**
 * Schedule export to GNOME Planner (.planner) for LibrePlan.
 *
 * LibrePlan's Import Project screen takes only .mpp and .planner files. Nothing open can write binary .mpp, so
 * this writes Planner's XML instead, which LibrePlan reads through the same MPXJ library and the same converter.
 * What LibrePlan takes from it: the WBS outline as nested tasks, dates, hours of work, milestones, links with
 * their type, Start No Earlier Than and Must Start On constraints, and the job calendar (work days, working hours,
 * holidays and working Saturdays). Lags and percent complete are written too (Planner reads them; LibrePlan drops
 * them). Crews and equipment are left out: LibrePlan does not import resources, and with "Both calendars and gantt
 * charts" picked it would turn each one into an empty calendar.
 *
 * Planner's format has only two constraints. Must Finish On becomes Must Start On at the task's start; the others
 * (Finish No Later Than and the like) are named in the task's note. A start the app holds for a reason the file
 * cannot show (a readiness gate, or a link to a task on another job) is written as Start No Earlier Than on that
 * date, as the MS Project and P6 exports do.
 *
 * Every task needs dates, or the reader fails: a TBD row is placed from today and says so in its note.
 * The file name must end in .planner; LibrePlan picks its reader from the name and names the project after it.
 */
import {
  makeIsWorkDay,
  outlineRows,
  workingTimes,
  type ExportTask,
  type MsProjectExportInput,
} from "./msProjectExport";

/** Planner day types: 0 = working, 1 = non-working, 2 = use base calendar. */
const WORKING = 0,
  NON_WORKING = 1;
/** Planner and MPXJ count lags and work in seconds, and a day of lag as 8 hours. */
const LAG_DAY_SECONDS = 8 * 3600;
const CONSTRAINT_NAMES: Record<string, string> = {
  alap: "As Late As Possible",
  snlt: "Start No Later Than",
  fnet: "Finish No Earlier Than",
  fnlt: "Finish No Later Than",
};

const esc = (s: string) =>
  s
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Line breaks in an attribute would be read back as spaces.
    .replace(/\r?\n/g, "&#10;");
const attrs = (pairs: [string, string | number | null | undefined][]) =>
  pairs
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? v : esc(v!)}"`)
    .join("");

const pad = (n: number) => String(n).padStart(2, "0");
/** Minutes from midnight as Planner's HHMM. */
const hhmm = (minutes: number) =>
  `${pad(Math.floor(minutes / 60))}${pad(Math.round(minutes % 60))}`;
/** YYYY-MM-DD and HHMM as Planner's date-time, e.g. 20261214T080000Z (read as local time). */
const stamp = (d: string, time = "0000") => `${d.replace(/-/g, "")}T${time}00Z`;

const dayMs = 86_400_000;
const toUtc = (d: string) =>
  Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isDay = (d: string | null | undefined): d is string =>
  !!d && /^\d{4}-\d{2}-\d{2}$/.test(d);

/** The export's local date and time, e.g. 2026-12-20 19:23:05; the date alone without createdAt. */
export function exportTime(
  input: Pick<MsProjectExportInput, "today" | "createdAt">
) {
  const at = input.createdAt ? new Date(input.createdAt) : null;
  if (!at || Number.isNaN(at.getTime())) return input.today;
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/** Write the schedule as a GNOME Planner file for LibrePlan's Import Project. */
export function buildPlannerXml(input: MsProjectExportInput): string {
  const cal = input.calendar;
  const periods = workingTimes(cal.hoursPerDay);
  const hoursPerDay = periods.reduce((sum, [a, b]) => sum + b - a, 0) / 60;
  const dayStart = hhmm(periods[0][0]);
  const dayFinish = hhmm(periods[periods.length - 1][1]);
  const isWorkDay = makeIsWorkDay(cal);
  /** Move n work days (n may be negative); n = 0 lands on the next work day. */
  const addWork = (d: string, n: number) => {
    let t = toUtc(d);
    const step = n < 0 ? -dayMs : dayMs;
    for (let i = 0; i < 400 && !isWorkDay(fromUtc(t)); i++) t += dayMs;
    for (
      let left = Math.abs(Math.round(n)), i = 0;
      left > 0 && i < 20000;
      i++
    ) {
      t += step;
      if (isWorkDay(fromUtc(t))) left--;
    }
    return fromUtc(t);
  };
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
  const hasChildren = (id: number) => !!children.get(id)?.length;
  const fileId = new Map(ordered.map((r, i) => [r.task.id, i + 1]));
  const outlineOf = new Map(ordered.map(r => [r.task.id, r.outline]));

  // Dates for every detail row first (TBD rows placed from today), then summaries span their children.
  const dates = new Map<
    number,
    { start: string; finish: string; tbd: boolean }
  >();
  for (const { task: t } of ordered) {
    if (hasChildren(t.id)) continue;
    const milestone = t.kind === "milestone";
    const tbd = !!t.datesTbd || !isDay(t.startDate);
    const start = tbd ? addWork(input.today, 0) : t.startDate!;
    const finish = milestone
      ? start
      : tbd
        ? addWork(start, Math.max(0, Math.ceil(t.durationDays) - 1))
        : isDay(t.finishDate) && t.finishDate >= start
          ? t.finishDate
          : start;
    dates.set(t.id, { start, finish, tbd });
  }
  const spanOf = (id: number): { start: string; finish: string } | null => {
    const own = dates.get(id);
    if (own) return own;
    let start: string | null = null,
      finish: string | null = null;
    for (const c of children.get(id) ?? []) {
      const s = spanOf(c.id);
      if (!s) continue;
      if (!start || s.start < start) start = s.start;
      if (!finish || s.finish > finish) finish = s.finish;
    }
    if (!start || !finish) return null;
    dates.set(id, { start, finish, tbd: false });
    return { start, finish };
  };
  for (const { task: t } of ordered) spanOf(t.id);

  const all = [...dates.values()];
  const projectStart =
    all.map(d => d.start).sort()[0] ?? addWork(input.today, 0);

  const linksTo = new Map<number, MsProjectExportInput["dependencies"]>();
  for (const l of input.dependencies)
    linksTo.set(l.successorId, [...(linksTo.get(l.successorId) ?? []), l]);

  const taskXml = (t: ExportTask, depth: number): string => {
    const summary = hasChildren(t.id);
    const milestone = !summary && t.kind === "milestone";
    const span = dates.get(t.id) ?? {
      start: projectStart,
      finish: projectStart,
      tbd: true,
    };
    const notes: string[] = [];
    if (t.description?.trim()) notes.push(t.description.trim());
    if (t.location?.trim()) notes.push(`Location: ${t.location.trim()}`);

    let constraint: { type: string; date: string } | null = null;
    const ct = t.constraintType;
    if (!summary && !milestone && ct !== "asap" && isDay(t.constraintDate)) {
      if (ct === "snet")
        constraint = { type: "start-no-earlier-than", date: t.constraintDate };
      else if (ct === "mso")
        constraint = { type: "must-start-on", date: t.constraintDate };
      else if (ct === "mfo" && !span.tbd) {
        constraint = { type: "must-start-on", date: span.start };
        notes.push(
          `SteelBuild Pro: Must Finish On ${t.constraintDate}, written as Must Start On ${span.start}.`
        );
      } else if (CONSTRAINT_NAMES[ct])
        notes.push(
          `SteelBuild Pro: ${CONSTRAINT_NAMES[ct]} ${t.constraintDate} (Planner files cannot carry this constraint).`
        );
    } else if (milestone && ct !== "asap" && isDay(t.constraintDate)) {
      if (ct === "snet" || ct === "mso")
        constraint = {
          type: ct === "snet" ? "start-no-earlier-than" : "must-start-on",
          date: t.constraintDate,
        };
      else if (CONSTRAINT_NAMES[ct] || ct === "mfo")
        notes.push(
          `SteelBuild Pro: ${CONSTRAINT_NAMES[ct] ?? "Must Finish On"} ${t.constraintDate} (Planner files cannot carry this constraint).`
        );
    }
    // Work that has started keeps its dates: LibrePlan has no actuals and would move it to the constraint.
    if (
      constraint &&
      !summary &&
      (isDay(t.actualStart) || t.percentComplete > 0)
    ) {
      notes.push(
        `SteelBuild Pro: ${constraint.type === "must-start-on" ? "Must Start On" : "Start No Earlier Than"} ${constraint.date} left out because the work has started.`
      );
      constraint = null;
    }
    // Hold a start that the importing tool would otherwise pull earlier.
    const driver = t.driver ?? "";
    const externalPred =
      driver.startsWith("pred:") && !fileId.has(Number(driver.split(":")[1]));
    if (
      !summary &&
      !span.tbd &&
      !constraint &&
      !t.actualStart &&
      t.schedulingMode !== "manual" &&
      (driver.startsWith("gate:") || externalPred)
    ) {
      constraint = { type: "start-no-earlier-than", date: span.start };
      notes.push(
        driver.startsWith("gate:")
          ? "SteelBuild Pro: start held by a readiness gate (material, approvals or similar). Exported as Start No Earlier Than."
          : "SteelBuild Pro: start driven by a task on another job. Exported as Start No Earlier Than."
      );
    }
    if (span.tbd && !summary)
      notes.push(
        "SteelBuild Pro: dates to be determined. Placed from the export date."
      );

    const workSeconds = milestone
      ? 0
      : Math.round(
          workDaysBetween(span.start, span.finish) * hoursPerDay * 3600
        );
    const pct = summary
      ? null
      : Math.round(Math.min(100, Math.max(0, t.percentComplete)));
    const links = summary
      ? []
      : (linksTo.get(t.id) ?? []).filter(
          l => fileId.has(l.predecessorId) && !hasChildren(l.predecessorId)
        );
    const indent = "  ".repeat(depth);
    const head =
      `${indent}<task` +
      attrs([
        ["id", fileId.get(t.id)!],
        ["name", t.name.slice(0, 255) || "(no name)"],
        ["note", notes.join("\n\n")],
        ["work", workSeconds],
        ["duration", workSeconds],
        ["start", stamp(span.start)],
        ["end", stamp(span.finish, milestone ? dayStart : dayFinish)],
        ["work-start", stamp(span.start, dayStart)],
        ["percent-complete", pct],
        ["priority", 0],
        ["type", milestone ? "milestone" : "normal"],
        ["scheduling", "fixed-duration"],
        ["wbs", t.wbs?.trim() || outlineOf.get(t.id)!],
      ]) +
      ">";
    const body: string[] = [];
    if (constraint)
      body.push(
        `${indent}  <constraint${attrs([
          ["type", constraint.type],
          ["time", stamp(constraint.date, dayStart)],
        ])}/>`
      );
    if (links.length)
      body.push(
        `${indent}  <predecessors>`,
        ...links.map(
          (l, i) =>
            `${indent}    <predecessor${attrs([
              ["id", i + 1],
              ["predecessor-id", fileId.get(l.predecessorId)!],
              [
                "type",
                ["FS", "SS", "FF", "SF"].includes(l.type) ? l.type : "FS",
              ],
              ["lag", Math.round(l.lagDays * LAG_DAY_SECONDS)],
            ])}/>`
        ),
        `${indent}  </predecessors>`
      );
    for (const c of children.get(t.id) ?? []) body.push(taskXml(c, depth + 1));
    return body.length
      ? `${head}\n${body.join("\n")}\n${indent}</task>`
      : head.replace(/>$/, "/>");
  };

  // LibrePlan refuses a calendar whose name is taken, so the name carries the job and the export time
  // (the exporting computer's clock), and each export can be imported again.
  const calendarName = `${input.title.slice(0, 80) || "Job"} calendar ${exportTime(input)}`;
  // Calendar: the week, the working hours (overridden day type 0) and the exception days.
  const week = (iso: number) =>
    cal.workDays.includes(iso) ? WORKING : NON_WORKING;
  const exceptionDays = [
    ...cal.holidays
      .filter(h => isDay(h.date))
      .map(h => ({ date: h.date, type: NON_WORKING })),
    ...(cal.workingDates ?? [])
      .filter(isDay)
      .map(date => ({ date, type: WORKING })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((e, i, list) => i === 0 || list[i - 1].date !== e.date);
  const calendarXml = [
    "  <calendars>",
    "    <day-types>",
    '      <day-type id="0" name="Working" description="A default working day"/>',
    '      <day-type id="1" name="Nonworking" description="A default non working day"/>',
    '      <day-type id="2" name="Use base" description="Use day from base calendar"/>',
    "    </day-types>",
    `    <calendar${attrs([
      ["id", 1],
      ["name", calendarName],
    ])}>`,
    `      <default-week${attrs([
      ["mon", week(1)],
      ["tue", week(2)],
      ["wed", week(3)],
      ["thu", week(4)],
      ["fri", week(5)],
      ["sat", week(6)],
      ["sun", week(7)],
    ])}/>`,
    "      <overridden-day-types>",
    '        <overridden-day-type id="0">',
    ...periods.map(
      ([a, b]) => `          <interval start="${hhmm(a)}" end="${hhmm(b)}"/>`
    ),
    "        </overridden-day-type>",
    "      </overridden-day-types>",
    ...(exceptionDays.length
      ? [
          "      <days>",
          ...exceptionDays.map(
            e =>
              `        <day date="${e.date.replace(/-/g, "")}" type="day-type" id="${e.type}"/>`
          ),
          "      </days>",
        ]
      : []),
    "    </calendar>",
    "  </calendars>",
  ];

  const top = children.get(null) ?? [];
  return [
    '<?xml version="1.0"?>',
    `<project${attrs([
      ["name", input.title],
      ["company", ""],
      ["manager", ""],
      ["phase", ""],
      ["project-start", stamp(projectStart)],
      ["mrproject-version", "2"],
      ["calendar", "1"],
    ])}>`,
    "  <properties/>",
    ...calendarXml,
    ...(top.length
      ? ["  <tasks>", ...top.map(t => taskXml(t, 2)), "  </tasks>"]
      : ["  <tasks/>"]),
    "</project>",
    "",
  ].join("\n");
}
