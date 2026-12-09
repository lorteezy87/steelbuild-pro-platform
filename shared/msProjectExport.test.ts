import { describe, expect, it } from "vitest";
import {
  buildMsProjectXml,
  workingTimes,
  type ExportTask,
  type MsProjectExportInput,
} from "./msProjectExport";
import { parseMsProject, parseXml } from "./scheduleExchange";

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

const input: MsProjectExportInput = {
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
      isCritical: true,
    }),
    task(12, "Seq 1 beams <W24>", {
      parentId: 10,
      sortOrder: 2,
      wbs: "1.2",
      startDate: "2026-12-16",
      finishDate: "2026-12-23",
      durationDays: 5,
      description: "Moment frames on grid C",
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
      schedulingMode: "manual",
      startDate: "2026-12-10",
      finishDate: "2026-12-11",
      durationDays: 2,
    }),
  ],
  dependencies: [
    { predecessorId: 11, successorId: 12, type: "SS", lagDays: 2 },
    { predecessorId: 12, successorId: 13, type: "FS", lagDays: 0 },
    { predecessorId: 13, successorId: 14, type: "FS", lagDays: -1 },
    { predecessorId: 999, successorId: 16, type: "FS", lagDays: 0 },
  ],
  assignments: [
    { taskId: 11, resource: "Raising gang A", allocationPct: 100 },
    { taskId: 12, resource: "Raising gang A", allocationPct: 150 },
    { taskId: 12, resource: "Crane 90T", allocationPct: 100 },
    { taskId: 10, resource: "Raising gang A", allocationPct: 100 },
  ],
  baseline: [{ taskId: 11, startDate: "2026-12-14", finishDate: "2026-12-16" }],
};

const kid = (
  node: { children: { tag: string; text: string }[] },
  tag: string
) => node.children.find(c => c.tag === tag)?.text ?? null;

describe("MS Project export", () => {
  const xml = buildMsProjectXml(input);
  const doc = parseXml(xml)!;
  const tasks = doc.children.find(c => c.tag === "Tasks")!.children;
  const byName = (name: string) => tasks.find(t => kid(t, "Name") === name)!;

  it("writes a well-formed MSPDI project with the job calendar", () => {
    expect(doc.tag).toBe("Project");
    expect(xml).toContain('xmlns="http://schemas.microsoft.com/project"');
    expect(kid(doc, "Title")).toBe("2417 Harbor & Main Parking");
    expect(kid(doc, "MinutesPerDay")).toBe("480");
    expect(kid(doc, "StartDate")).toBe("2026-12-10T08:00:00");
    const days = doc.children
      .find(c => c.tag === "Calendars")!
      .children[0].children.find(c => c.tag === "WeekDays")!.children;
    // Sunday and Saturday off, Monday on, plus the holiday and the working Saturday.
    expect(days.map(d => [kid(d, "DayType"), kid(d, "DayWorking")])).toEqual([
      ["1", "0"],
      ["2", "1"],
      ["3", "1"],
      ["4", "1"],
      ["5", "1"],
      ["6", "1"],
      ["7", "0"],
      ["0", "1"],
      ["0", "0"],
    ]);
  });

  it("keeps the WBS outline, milestones, links, progress and notes", () => {
    expect(
      tasks.map(t => [kid(t, "UID"), kid(t, "OutlineNumber"), kid(t, "Name")])
    ).toEqual([
      ["0", "0", "2417 Harbor & Main Parking"],
      ["1", "1", "Level 2 erection"],
      ["2", "1.1", "Seq 1 columns"],
      ["3", "1.2", "Seq 1 beams <W24>"],
      ["4", "2", "Deck released"],
      ["5", "3", "Stair 2 delivery"],
      ["6", "4", "Punch list"],
      ["7", "5", "Embed survey"],
    ]);
    const cols = byName("Seq 1 columns");
    expect(kid(cols, "Start")).toBe("2026-12-14T08:00:00");
    expect(kid(cols, "Finish")).toBe("2026-12-17T17:00:00");
    expect(kid(cols, "Duration")).toBe("PT32H0M0S");
    expect(kid(cols, "PercentComplete")).toBe("50");
    expect(kid(cols, "ActualStart")).toBe("2026-12-14T08:00:00");
    expect(kid(cols, "Critical")).toBe("1");
    const bl = cols.children.find(c => c.tag === "Baseline")!;
    expect(kid(bl, "Duration")).toBe("PT24H0M0S");
    expect(kid(byName("Level 2 erection"), "Summary")).toBe("1");
    expect(kid(byName("Deck released"), "Milestone")).toBe("1");
    expect(kid(byName("Deck released"), "ConstraintType")).toBe("7");
    expect(kid(byName("Deck released"), "ConstraintDate")).toBe(
      "2026-12-24T17:00:00"
    );
    expect(kid(byName("Seq 1 beams <W24>"), "Notes")).toBe(
      "Moment frames on grid C"
    );
  });

  it("holds gate-driven starts and marks TBD and manual rows", () => {
    const gated = byName("Stair 2 delivery");
    expect(kid(gated, "ConstraintType")).toBe("4");
    expect(kid(gated, "ConstraintDate")).toBe("2027-01-04T08:00:00");
    expect(kid(gated, "Notes")).toMatch(/readiness gate/);
    const tbd = byName("Punch list");
    expect(kid(tbd, "Start")).toBeNull();
    expect(kid(tbd, "Estimated")).toBe("1");
    const manual = byName("Embed survey");
    expect(kid(manual, "Manual")).toBe("1");
    expect(kid(manual, "ManualStart")).toBe("2026-12-10T08:00:00");
    // The link from another job is not in the file.
    expect(manual.children.some(c => c.tag === "PredecessorLink")).toBe(false);
  });

  it("lists crews and equipment as resources on detail tasks only", () => {
    const res = doc.children.find(c => c.tag === "Resources")!.children;
    expect(res.map(r => [kid(r, "Name"), kid(r, "MaxUnits")])).toEqual([
      ["Raising gang A", "1.50"],
      ["Crane 90T", "1.00"],
    ]);
    const asg = doc.children.find(c => c.tag === "Assignments")!.children;
    expect(
      asg.map(a => [kid(a, "TaskUID"), kid(a, "ResourceUID"), kid(a, "Units")])
    ).toEqual([
      ["2", "1", "1.00"],
      ["3", "1", "1.50"],
      ["3", "2", "1.00"],
    ]);
  });

  it("reads back through the app's own MS Project import", () => {
    const back = parseMsProject(xml);
    expect(back.name).toBe("2417 Harbor & Main Parking");
    expect(
      back.tasks.map(t => [t.name, t.parentKey, t.kind, t.durationDays])
    ).toEqual([
      ["Level 2 erection", null, "task", 9], // includes the working Saturday
      ["Seq 1 columns", "1", "task", 4],
      ["Seq 1 beams <W24>", "1", "task", 5],
      ["Deck released", null, "milestone", 0],
      ["Stair 2 delivery", null, "task", 2],
      ["Punch list", null, "task", 3],
      ["Embed survey", null, "task", 2],
    ]);
    expect(back.links).toEqual([
      { from: "2", to: "3", type: "SS", lagDays: 2 },
      { from: "3", to: "4", type: "FS", lagDays: 0 },
      { from: "4", to: "5", type: "FS", lagDays: -1 },
    ]);
    expect(back.tasks.find(t => t.name === "Deck released")).toMatchObject({
      constraintType: "fnlt",
      constraintDate: "2026-12-24",
    });
  });

  it("splits the working day around lunch", () => {
    expect(workingTimes(8)).toEqual([
      [480, 720],
      [780, 1020],
    ]);
    expect(workingTimes(10)).toEqual([
      [480, 720],
      [780, 1140],
    ]);
    expect(workingTimes(4)).toEqual([[480, 720]]);
  });
});
