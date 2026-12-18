import { describe, expect, it } from "vitest";
import { reportWarnings, startFromPrevious } from "./reportChecks";

const crew = (userId: number, st: number, ot = 0) => ({
  userId,
  jobRoleId: null,
  taskId: null,
  stHours: st,
  otHours: ot,
});

describe("checks before a daily report is submitted", () => {
  it("passes a normal day", () => {
    expect(
      reportWarnings({
        workPerformed: "Set L2 beams grid A-C",
        crew: [crew(1, 8), crew(2, 8, 2)],
        equipment: [{ equipmentId: 5, operatingHours: 6, standbyHours: 2 }],
        progress: [{ taskId: 9, tons: 12.5, pieces: 40, note: null }],
      })
    ).toEqual([]);
  });
  it("flags 0-hour crew, idle equipment, 0-ton lines and a long day", () => {
    const w = reportWarnings(
      {
        workPerformed: "Set beams",
        crew: [crew(1, 0), crew(2, 16)],
        equipment: [{ equipmentId: 5, operatingHours: 0, standbyHours: 0 }],
        progress: [{ taskId: 9, tons: 0, pieces: 0, note: null }],
      },
      {
        person: id => (id === 1 ? "Joe" : "Ana"),
        equipment: () => "Grove 90t",
        task: () => "SEQ-2",
      }
    );
    expect(w).toEqual([
      "Joe has 0 hours. Enter hours or remove the line.",
      "Ana (16 h): over 14 hours in one day. Check for a typo.",
      "Grove 90t: 0 operating and 0 standby hours. Enter hours or remove the line.",
      "SEQ-2: 0 tons and 0 pieces. Enter what was set or remove the line.",
    ]);
  });
  it("asks what the crew did when there are hours but nothing else", () => {
    expect(
      reportWarnings({
        workPerformed: " ",
        crew: [crew(1, 8)],
        equipment: [],
        progress: [],
      })
    ).toEqual(["Work performed is blank. Say what the crew did."]);
    expect(
      reportWarnings({
        workPerformed: "",
        crew: [],
        equipment: [],
        progress: [],
      })
    ).toContain("No crew on the report.");
  });
  it("shortens a long list of names", () => {
    const w = reportWarnings({
      workPerformed: "x",
      crew: [1, 2, 3, 4, 5].map(id => crew(id, 0)),
      equipment: [],
      progress: [],
    });
    expect(w[0]).toBe(
      "Person 1, Person 2, Person 3 and 2 more have 0 hours. Enter hours or remove the line."
    );
  });
});

describe("starting a report from the last one", () => {
  it("copies crew and equipment, and only open sequences with no tons", () => {
    const start = startFromPrevious(
      {
        reportDate: "2026-12-16",
        crew: [
          { ...crew(1, 8, 1), taskId: 7 },
          { ...crew(2, 8), taskId: 8 },
        ],
        equipment: [{ equipmentId: 5, operatingHours: 8, standbyHours: 0 }],
        taskIds: [7, 8],
      },
      new Set([7])
    );
    expect(
      start.crew.map(c => [c.userId, c.taskId, c.stHours, c.otHours])
    ).toEqual([
      [1, 7, 8, 1],
      [2, null, 8, 0],
    ]);
    expect(start.equipment).toEqual([
      { equipmentId: 5, operatingHours: 8, standbyHours: 0 },
    ]);
    expect(start.progress).toEqual([
      { taskId: 7, tons: 0, pieces: 0, note: null },
    ]);
  });
});
