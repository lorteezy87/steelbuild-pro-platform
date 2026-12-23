import { describe, expect, it } from "vitest";
import {
  COLUMNS,
  cellPatch,
  entryWidth,
  parseDateEntry,
  parseQuickTask,
  parseQuickTasks,
  shiftWorkDays,
} from "./editing";
import { rulerSpans, type GanttTask, type WorkCalendar } from "./model";

const calendar: WorkCalendar = {
  hoursPerDay: 8,
  workDays: [1, 2, 3, 4, 5],
  holidays: [{ date: "2026-11-26", name: "Thanksgiving" }],
  workingDates: [],
};
const today = "2026-11-23"; // a Monday
const ctx = (current: string | null) => ({ today, current, calendar });

describe("date shortcuts in the schedule grid", () => {
  it("takes today, tomorrow and written dates in the job's year", () => {
    expect(parseDateEntry("t", "mdy", ctx(null))).toBe("2026-11-23");
    expect(parseDateEntry(" Today ", "mdy", ctx(null))).toBe("2026-11-23");
    expect(parseDateEntry("tom", "mdy", ctx(null))).toBe("2026-11-24");
    expect(parseDateEntry("12/1", "mdy", ctx(null))).toBe("2026-12-01");
    expect(parseDateEntry("Dec 1 2027", "mdy", ctx(null))).toBe("2027-12-01");
  });
  it("moves the current date by work days, skipping weekends and holidays", () => {
    expect(parseDateEntry("+3", "mdy", ctx("2026-11-23"))).toBe("2026-11-27"); // Tue, Wed, (Thu holiday), Fri
    expect(parseDateEntry("+5d", "mdy", ctx("2026-11-20"))).toBe("2026-11-30");
    expect(parseDateEntry("-1", "mdy", ctx("2026-11-23"))).toBe("2026-11-20");
    expect(shiftWorkDays("2026-11-23", 0, calendar)).toBe("2026-11-23");
    expect(() => parseDateEntry("+3", "mdy", ctx(null))).toThrow(
      /no date here to move/
    );
    expect(() => parseDateEntry("next week", "mdy", ctx("2026-11-23"))).toThrow(
      /valid date/
    );
  });
  it("reads a date without a year as the one nearest the cell's own date", () => {
    // 1/5 typed on a December task is next month, not eleven months ago.
    expect(parseDateEntry("1/5", "mdy", ctx("2026-12-21"))).toBe("2027-01-05");
    expect(parseDateEntry("Dec 28", "mdy", ctx("2027-01-04"))).toBe(
      "2026-12-28"
    );
    expect(parseDateEntry("1/5", "mdy", ctx(null))).toBe("2027-01-05");
    expect(parseDateEntry("2/29", "mdy", ctx("2027-12-01"))).toBe("2028-02-29");
    expect(() => parseDateEntry("2/30", "mdy", ctx("2026-12-21"))).toThrow(
      /valid date/
    );
  });
  it("reads back the Spanish months the screens show", () => {
    expect(parseDateEntry("5 ene 2027", "dmy", ctx(null))).toBe("2027-01-05");
    expect(parseDateEntry("dic 14 2026", "mdy", ctx(null))).toBe("2026-12-14");
  });
  it("applies a shortcut through the same rules as a typed date", () => {
    const task = {
      id: 1,
      kind: "task",
      schedulingMode: "manual",
      startDate: "2026-11-23",
      finishDate: "2026-11-25",
      durationDays: 3,
    } as GanttTask;
    expect(cellPatch(task, "startDate", "+1", calendar, "mdy", today)).toEqual({
      startDate: "2026-11-24",
      finishDate: "2026-11-27",
    });
    expect(cellPatch(task, "finishDate", "+2", calendar, "mdy", today)).toEqual(
      { durationDays: 5, finishDate: "2026-11-30" }
    ); // 23, 24, 25, 27, 30: the holiday is not a work day
    expect(
      cellPatch(
        { ...task, schedulingMode: "auto" } as GanttTask,
        "startDate",
        "t",
        calendar,
        "mdy",
        today
      )
    ).toEqual({ constraintType: "snet", constraintDate: "2026-11-23" });
    // Without today (older callers) plain dates still work and shortcuts are rejected rather than guessed.
    expect(() => cellPatch(task, "startDate", "t", calendar, "mdy")).toThrow();
  });
});

describe("quick entry", () => {
  const q = (line: string) => parseQuickTask(line, calendar, "mdy", today);
  it("reads name, duration and start in any sensible form", () => {
    expect(q("Erect Building A")).toEqual({
      name: "Erect Building A",
      kind: "task",
    });
    expect(q("Erect Building A, 5d")).toEqual({
      name: "Erect Building A",
      kind: "task",
      durationDays: 5,
    });
    expect(q("Erect Building A, 2w, 12/1")).toEqual({
      name: "Erect Building A",
      kind: "task",
      durationDays: 10,
      startDate: "2026-12-01",
    });
    expect(q("Erect Building A, 12/1, 5")).toEqual({
      name: "Erect Building A",
      kind: "task",
      durationDays: 5,
      startDate: "2026-12-01",
    });
    expect(q("Deck, plumb and bolt, 3d")).toEqual({
      name: "Deck, plumb and bolt",
      kind: "task",
      durationDays: 3,
    });
    expect(q("Stair 2\t4\t11/28/2026")).toEqual({
      name: "Stair 2",
      kind: "task",
      durationDays: 4,
      startDate: "2026-11-30",
    }); // Saturday moves to Monday
    expect(q("Mobilize, today")).toEqual({
      name: "Mobilize",
      kind: "task",
      startDate: "2026-11-23",
    });
  });
  it("makes milestones from a 0 duration or a milestone prefix, and keeps numbers that belong to the name", () => {
    expect(q("Crane on site, 0d, 12/1")).toEqual({
      name: "Crane on site",
      kind: "milestone",
      startDate: "2026-12-01",
    });
    expect(q("MS: Topping out")).toEqual({
      name: "Topping out",
      kind: "milestone",
    });
    expect(q("Level 2, Area 4")).toEqual({
      name: "Level 2, Area 4",
      kind: "task",
    });
    expect(q("Building 5")).toEqual({ name: "Building 5", kind: "task" });
    expect(q("Sequence 7, 3")).toEqual({
      name: "Sequence 7",
      kind: "task",
      durationDays: 3,
    });
  });
  it("rejects an empty or oversized name", () => {
    expect(() => q("  ")).toThrow(/task name first/);
    expect(() => q(", 5d")).toThrow(/task name first/);
    expect(() => q("x".repeat(256))).toThrow(/255/);
  });
  it("takes a pasted list, skipping blanks and list markers, and names the bad line", () => {
    expect(
      parseQuickTasks(
        "1. Mobilize, 1d\n\n- Erect A, 5d\n• Detail A\t3\n",
        calendar,
        "mdy",
        today
      ).map(t => [t.name, t.durationDays])
    ).toEqual([
      ["Mobilize", 1],
      ["Erect A", 5],
      ["Detail A", 3],
    ]);
    expect(() =>
      parseQuickTasks("Mobilize\n, 5d", calendar, "mdy", today)
    ).toThrow(/^Line 2: /);
    expect(() =>
      parseQuickTasks(
        Array.from({ length: 101 }, (_, i) => `Task ${i}`).join("\n"),
        calendar,
        "mdy",
        today
      )
    ).toThrow(/100 tasks/);
  });
});

describe("grid and time scale layout", () => {
  it("keeps every typed-in column together on the left and opens the pane that wide", () => {
    expect(COLUMNS.map(c => c.key)).toEqual([
      "wbs",
      "name",
      "durationDays",
      "startDate",
      "finishDate",
      "percentComplete",
      "preds",
      "ready",
      "crew",
      "health",
    ]);
    const all = COLUMNS.map(c => c.key);
    expect(entryWidth(all, 120)).toBe(120 + 56 + 250 + 58 + 108 + 108 + 56);
    expect(entryWidth(["wbs", "name", "crew"], 120)).toBe(120 + 56 + 250);
    expect(entryWidth(["crew", "health"], 120)).toBe(120);
  });
  it("labels the upper band by month, or by year at month zoom, clipped to the range", () => {
    expect(rulerSpans("2026-11-23", 45, "week", 0, 45)).toEqual([
      { index: 0, length: 8, label: "November 2026" },
      { index: 8, length: 31, label: "December 2026" },
      { index: 39, length: 6, label: "January 2027" },
    ]);
    expect(
      rulerSpans("2026-11-23", 500, "month", 0, 500).map(s => [
        s.label,
        s.length,
      ])
    ).toEqual([
      ["2026", 39],
      ["2027", 365],
      ["2028", 96],
    ]);
    expect(rulerSpans("2026-11-23", 0, "day", 0, 0)).toEqual([]);
  });
});

describe("TBD in a date cell", () => {
  const task = {
    id: 1,
    kind: "task",
    schedulingMode: "auto",
    startDate: "2026-11-23",
    finishDate: "2026-11-25",
    durationDays: 3,
    percentComplete: 0,
    actualStart: null,
    isSummary: false,
    datesTbd: false,
    driver: "start",
  } as GanttTask;
  const tbd = {
    ...task,
    startDate: null,
    finishDate: null,
    datesTbd: true,
    driver: "tbd",
  } as GanttTask;
  it("typed in Start or Finish marks the task TBD", () => {
    for (const text of ["tbd", " TBD ", "Tba", "to be determined"])
      expect(
        cellPatch(task, "startDate", text, calendar, "mdy", today)
      ).toEqual({ datesTbd: true });
    expect(
      cellPatch(task, "finishDate", "TBD", calendar, "mdy", today)
    ).toEqual({ datesTbd: true });
  });
  it("is refused on a started task and on a summary row", () => {
    expect(() =>
      cellPatch(
        { ...task, percentComplete: 10 } as GanttTask,
        "startDate",
        "tbd",
        calendar,
        "mdy",
        today
      )
    ).toThrow(/has started/);
    expect(() =>
      cellPatch(
        { ...task, actualStart: "2026-11-23" } as GanttTask,
        "startDate",
        "tbd",
        calendar,
        "mdy",
        today
      )
    ).toThrow(/has started/);
    expect(() =>
      cellPatch(
        { ...task, isSummary: true } as GanttTask,
        "startDate",
        "tbd",
        calendar,
        "mdy",
        today
      )
    ).toThrow(/under this summary row/);
  });
  it("a date typed on a TBD task schedules it; an emptied cell hands it back to its links", () => {
    expect(cellPatch(tbd, "startDate", "12/1", calendar, "mdy", today)).toEqual(
      { constraintType: "snet", constraintDate: "2026-12-01", datesTbd: false }
    );
    expect(
      cellPatch(
        { ...tbd, schedulingMode: "manual" } as GanttTask,
        "startDate",
        "12/1",
        calendar,
        "mdy",
        today
      )
    ).toEqual({
      startDate: "2026-12-01",
      finishDate: "2026-12-03",
      datesTbd: false,
    });
    expect(cellPatch(tbd, "startDate", "", calendar, "mdy", today)).toEqual({
      datesTbd: false,
    });
    // A finish alone gives the start, from the duration. 12/5 is a Saturday, so it ends Friday.
    expect(
      cellPatch(tbd, "finishDate", "12/5", calendar, "mdy", today)
    ).toEqual({
      constraintType: "snet",
      constraintDate: "2026-12-02",
      datesTbd: false,
    });
    expect(cellPatch(task, "startDate", "", calendar, "mdy", today)).toEqual({
      constraintType: "asap",
    });
    expect(() =>
      cellPatch(
        { ...task, percentComplete: 40 } as GanttTask,
        "startDate",
        "",
        calendar,
        "mdy",
        today
      )
    ).toThrow(/has started/);
  });
  it("works in quick add", () => {
    expect(
      parseQuickTask("Bldg. E Phase 2, TBD", calendar, "mdy", today)
    ).toEqual({ name: "Bldg. E Phase 2", kind: "task", datesTbd: true });
    expect(
      parseQuickTask("Steel misc. items, 5d, tbd", calendar, "mdy", today)
    ).toEqual({
      name: "Steel misc. items",
      kind: "task",
      durationDays: 5,
      datesTbd: true,
    });
    expect(parseQuickTask("Scope TBD", calendar, "mdy", today)).toEqual({
      name: "Scope TBD",
      kind: "task",
    });
  });
});
