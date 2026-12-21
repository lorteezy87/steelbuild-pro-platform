import { describe, expect, it } from "vitest";
import type { ExportTask, MsProjectExportInput } from "./msProjectExport";
import { buildPlannerXml, exportTime } from "./plannerExport";

const task = (
  id: number,
  name: string,
  extra: Partial<ExportTask> = {}
): ExportTask => ({
  id,
  parentId: null,
  sortOrder: id,
  wbs: null,
  name,
  kind: "task",
  isSummary: false,
  schedulingMode: "auto",
  constraintType: "asap",
  constraintDate: null,
  startDate: null,
  finishDate: null,
  durationDays: 1,
  percentComplete: 0,
  actualStart: null,
  actualFinish: null,
  ...extra,
});

const plannerSample: MsProjectExportInput = {
  title: "2417 Harbor & Main Parking",
  today: "2026-12-08",
  calendar: {
    hoursPerDay: 8,
    workDays: [1, 2, 3, 4, 5],
    holidays: [{ date: "2026-12-25", name: "Christmas" }],
    workingDates: ["2026-12-19"],
  },
  tasks: [
    task(10, "Level 2 erection", {
      isSummary: true,
      wbs: "1",
      startDate: "2026-12-14",
      finishDate: "2026-12-23",
      durationDays: 8,
    }),
    task(11, "Seq 1 columns", {
      parentId: 10,
      sortOrder: 1,
      wbs: "1.1",
      startDate: "2026-12-14",
      finishDate: "2026-12-17",
      durationDays: 4,
      percentComplete: 50,
      actualStart: "2026-12-14",
    }),
    task(12, "Seq 1 beams <W24>", {
      parentId: 10,
      sortOrder: 2,
      wbs: "1.2",
      startDate: "2026-12-16",
      finishDate: "2026-12-23",
      durationDays: 5,
      description: "Moment frames on grid C\nSee RFI 14",
      constraintType: "mso",
      constraintDate: "2026-12-16",
    }),
    task(13, "Deck released", {
      kind: "milestone",
      sortOrder: 20,
      startDate: "2026-12-23",
      finishDate: "2026-12-23",
      durationDays: 0,
      constraintType: "fnlt",
      constraintDate: "2026-12-24",
    }),
    task(14, "Stair 2 delivery", {
      sortOrder: 30,
      startDate: "2027-01-04",
      finishDate: "2027-01-05",
      durationDays: 2,
      driver: "gate:7",
    }),
    task(15, "Punch list", { sortOrder: 40, datesTbd: true, durationDays: 3 }),
    task(16, "Embed survey", {
      sortOrder: 50,
      startDate: "2026-12-10",
      finishDate: "2026-12-11",
      durationDays: 2,
      constraintType: "snet",
      constraintDate: "2026-12-10",
    }),
    task(17, "Touch-up paint", {
      sortOrder: 60,
      startDate: "2027-01-06",
      finishDate: "2027-01-06",
      durationDays: 1,
      constraintType: "mfo",
      constraintDate: "2027-01-06",
    }),
  ],
  dependencies: [
    { predecessorId: 11, successorId: 12, type: "SS", lagDays: 2 },
    { predecessorId: 12, successorId: 13, type: "FS", lagDays: 0 },
    { predecessorId: 13, successorId: 14, type: "FS", lagDays: -1 },
    { predecessorId: 14, successorId: 17, type: "FF", lagDays: 1 },
    // From another job: not in the file.
    { predecessorId: 999, successorId: 16, type: "FS", lagDays: 0 },
    // From a summary row: not carried.
    { predecessorId: 10, successorId: 15, type: "FS", lagDays: 0 },
  ],
  assignments: [
    { taskId: 11, resource: "Raising gang A", allocationPct: 100 },
    { taskId: 12, resource: "Raising gang A", allocationPct: 150 },
    { taskId: 12, resource: "Crane 90T", allocationPct: 100 },
    { taskId: 10, resource: "Raising gang A", allocationPct: 100 },
  ],
};

/** Elements with their attributes, in document order. */
const elements = (xml: string, tag: string) =>
  [
    ...xml.matchAll(
      new RegExp(`<${tag}((?:\\s+[\\w-]+="[^"]*")*)\\s*/?>`, "g")
    ),
  ].map(m =>
    Object.fromEntries(
      [...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])
    )
  );

describe("Planner export for LibrePlan", () => {
  const xml = buildPlannerXml(plannerSample);
  const tasks = elements(xml, "task");
  const byName = (name: string) => tasks.find(t => t.name === name)!;

  it("writes a Planner project with the job calendar", () => {
    expect(xml.startsWith('<?xml version="1.0"?>\n<project ')).toBe(true);
    const [project] = elements(xml, "project");
    expect(project).toMatchObject({
      name: "2417 Harbor &amp; Main Parking",
      "project-start": "20261208T000000Z", // the TBD row placed from today
      "mrproject-version": "2",
      calendar: "1",
    });
    expect(elements(xml, "default-week")[0]).toEqual({
      mon: "0",
      tue: "0",
      wed: "0",
      thu: "0",
      fri: "0",
      sat: "1",
      sun: "1",
    });
    expect(elements(xml, "interval")).toEqual([
      { start: "0800", end: "1200" },
      { start: "1300", end: "1700" },
    ]);
    expect(elements(xml, "day")).toEqual([
      { date: "20261219", type: "day-type", id: "0" },
      { date: "20261225", type: "day-type", id: "1" },
    ]);
  });

  it("nests the WBS and writes dates, work and milestones", () => {
    expect(tasks.map(t => [t.id, t.wbs, t.name])).toEqual([
      ["1", "1", "Level 2 erection"],
      ["2", "1.1", "Seq 1 columns"],
      ["3", "1.2", "Seq 1 beams &lt;W24&gt;"],
      ["4", "2", "Deck released"],
      ["5", "3", "Stair 2 delivery"],
      ["6", "4", "Punch list"],
      ["7", "5", "Embed survey"],
      ["8", "6", "Touch-up paint"],
    ]);
    expect(xml).toMatch(
      /<task id="1"[^>]*>\s*<task id="2"[^>]*\/>\s*<task id="3"[\s\S]*?<\/task>\s*<\/task>/
    );
    expect(byName("Seq 1 columns")).toMatchObject({
      start: "20261214T000000Z",
      "work-start": "20261214T080000Z",
      end: "20261217T170000Z",
      work: String(4 * 8 * 3600),
      "percent-complete": "50",
      type: "normal",
    });
    // The summary spans its rows, including the working Saturday.
    expect(byName("Level 2 erection")).toMatchObject({
      end: "20261223T170000Z",
      work: String(9 * 8 * 3600),
    });
    expect(byName("Level 2 erection")["percent-complete"]).toBeUndefined();
    expect(byName("Deck released")).toMatchObject({
      type: "milestone",
      work: "0",
      end: "20261223T080000Z",
    });
    expect(byName("Seq 1 beams &lt;W24&gt;").note).toBe(
      "Moment frames on grid C&#10;See RFI 14"
    );
  });

  it("writes links with type and lag, leaving out other jobs and summaries", () => {
    expect(elements(xml, "predecessor")).toEqual([
      { id: "1", "predecessor-id": "2", type: "SS", lag: String(2 * 28800) },
      { id: "1", "predecessor-id": "3", type: "FS", lag: "0" },
      { id: "1", "predecessor-id": "4", type: "FS", lag: "-28800" },
      { id: "1", "predecessor-id": "5", type: "FF", lag: "28800" },
    ]);
  });

  it("maps constraints to the two Planner has", () => {
    expect(elements(xml, "constraint")).toEqual([
      { type: "must-start-on", time: "20261216T080000Z" },
      { type: "start-no-earlier-than", time: "20270104T080000Z" }, // gate hold
      { type: "start-no-earlier-than", time: "20261210T080000Z" },
      { type: "must-start-on", time: "20270106T080000Z" }, // from Must Finish On
    ]);
    expect(byName("Deck released").note).toMatch(
      /Finish No Later Than 2026-12-24/
    );
    expect(byName("Stair 2 delivery").note).toMatch(/readiness gate/);
    expect(byName("Touch-up paint").note).toMatch(/Must Finish On/);
  });

  it("places TBD rows from today so every task has dates", () => {
    expect(byName("Punch list")).toMatchObject({
      start: "20261208T000000Z",
      end: "20261210T170000Z",
      work: String(3 * 8 * 3600),
    });
    expect(byName("Punch list").note).toMatch(/to be determined/);
  });

  it("leaves crews out, so LibrePlan does not turn them into calendars", () => {
    expect(xml).not.toContain("<resource");
    expect(xml).not.toContain("<allocation");
    expect(elements(xml, "calendar")).toEqual([
      { id: "1", name: "2417 Harbor &amp; Main Parking calendar 2026-12-08" },
    ]);
  });

  it("names the calendar with the export time, so a re-import does not clash", () => {
    const createdAt = "2026-12-21T02:23:05.000Z";
    const at = new Date(createdAt);
    const p = (n: number) => String(n).padStart(2, "0");
    const local = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())}:05`;
    expect(exportTime({ today: "2026-12-20", createdAt })).toBe(local);
    expect(exportTime({ today: "2026-12-20" })).toBe("2026-12-20");
    const named = buildPlannerXml({ ...plannerSample, createdAt });
    expect(elements(named, "calendar")[0].name).toBe(
      `2417 Harbor &amp; Main Parking calendar ${local}`
    );
    const later = buildPlannerXml({
      ...plannerSample,
      createdAt: "2026-12-21T02:24:40.000Z",
    });
    expect(elements(later, "calendar")[0].name).not.toBe(
      elements(named, "calendar")[0].name
    );
  });

  it("leaves constraints off work that has started", () => {
    const started = buildPlannerXml({
      ...plannerSample,
      tasks: [
        task(1, "Pour date", {
          startDate: "2026-12-16",
          finishDate: "2026-12-16",
          percentComplete: 100,
          constraintType: "snet",
          constraintDate: "2026-12-22",
        }),
        task(2, "Fence", {
          startDate: "2026-12-21",
          finishDate: "2027-01-06",
          actualStart: "2026-12-21",
          constraintType: "mso",
          constraintDate: "2027-01-11",
        }),
      ],
      dependencies: [],
    });
    expect(elements(started, "constraint")).toEqual([]);
    expect(elements(started, "task")[0].note).toMatch(
      /Start No Earlier Than 2026-12-22 left out because the work has started/
    );
  });

  it("writes a valid file for an empty schedule and a 10-hour Saturday crew", () => {
    const empty = buildPlannerXml({
      ...plannerSample,
      tasks: [],
      dependencies: [],
      assignments: [],
      calendar: { hoursPerDay: 10, workDays: [1, 2, 3, 4, 5, 6], holidays: [] },
    });
    expect(empty).toContain("<tasks/>");
    expect(elements(empty, "default-week")[0].sat).toBe("0");
    expect(elements(empty, "interval")).toEqual([
      { start: "0800", end: "1200" },
      { start: "1300", end: "1900" },
    ]);
  });
});
