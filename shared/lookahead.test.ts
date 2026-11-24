import { describe, expect, it } from "vitest";
import { WorkCalendar } from "../server/engine/calendar";
import {
  activeInWindow,
  barOnDay,
  dateInWindow,
  dayColumns,
  detectHolds,
  lookaheadWindow,
  relatedTaskIds,
  shiftLookaheadDay,
  validLookaheadDay,
  type LookaheadTaskLike,
} from "./lookahead";
const task: LookaheadTaskLike = {
  id: 1,
  projectId: 10,
  parentId: null,
  kind: "sequence",
  startDate: "2026-11-02",
  finishDate: "2026-11-20",
  status: "in_progress",
  percentComplete: 25,
};
const window = { from: "2026-11-02", to: "2026-11-22" };
describe("look-ahead window", () => {
  it("defaults to Monday with an inclusive 21-day span", () =>
    expect(lookaheadWindow("2026-11-07")).toEqual(window));
  it("honors Sunday week start", () =>
    expect(lookaheadWindow("2026-11-07", "sun")).toEqual({
      from: "2026-11-01",
      to: "2026-11-21",
    }));
  it("does not move a Sunday when Sunday is the preference", () =>
    expect(lookaheadWindow("2026-11-08", "sun").from).toBe("2026-11-08"));
  it("rolls across years without timezone shifts", () =>
    expect(lookaheadWindow("2027-01-01")).toEqual({
      from: "2026-12-28",
      to: "2027-01-17",
    }));
  it("rejects malformed and impossible dates", () => {
    expect(validLookaheadDay("2026-02-30")).toBe(false);
    expect(validLookaheadDay("2024-02-29")).toBe(true);
    expect(() => lookaheadWindow("no")).toThrow();
  });
  it("supports previous and next week navigation", () => {
    expect(shiftLookaheadDay(window.from, 7)).toBe("2026-11-09");
    expect(shiftLookaheadDay(window.from, -7)).toBe("2026-10-26");
  });
});
describe("active-in-window", () => {
  it("includes work overlapping either boundary", () => {
    expect(activeInWindow({ ...task, finishDate: window.from }, window)).toBe(
      true
    );
    expect(
      activeInWindow(
        { ...task, startDate: window.to, finishDate: window.to },
        window
      )
    ).toBe(true);
  });
  it("excludes complete work and missing dates", () => {
    for (const patch of [
      { status: "done" },
      { percentComplete: 100 },
      { startDate: null },
      { finishDate: null },
    ])
      expect(activeInWindow({ ...task, ...patch }, window)).toBe(false);
  });
  it("excludes work wholly outside the window", () => {
    expect(activeInWindow({ ...task, finishDate: "2026-11-01" }, window)).toBe(
      false
    );
    expect(
      activeInWindow(
        { ...task, startDate: "2026-11-23", finishDate: "2026-11-25" },
        window
      )
    ).toBe(false);
  });
  it("includes delivery dates only within inclusive boundaries", () => {
    expect(dateInWindow(window.from, window)).toBe(true);
    expect(dateInWindow(null, window)).toBe(false);
    expect(dateInWindow("2026-11-23", window)).toBe(false);
  });
});
describe("day columns and bars", () => {
  it("shows 21 aligned calendar columns and 15 default working days", () => {
    const columns = dayColumns(window);
    expect(columns).toHaveLength(21);
    expect(columns.filter(c => c.isWorking)).toHaveLength(15);
    expect(columns.map(c => c.week)).toEqual([
      ...Array(7).fill(0),
      ...Array(7).fill(1),
      ...Array(7).fill(2),
    ]);
  });
  it("honors calendar holidays and Saturday work overrides", () => {
    const cal = new WorkCalendar({
      workDays: [1, 2, 3, 4, 5],
      hoursPerDay: 8,
      exceptions: [
        { date: "2026-11-11", isWorking: false },
        { date: "2026-11-07", isWorking: true },
      ],
    });
    const columns = dayColumns(window, d => cal.isWorkDay(d));
    expect(columns.find(c => c.date === "2026-11-11")?.isWorking).toBe(false);
    expect(columns.find(c => c.date === "2026-11-07")?.isWorking).toBe(true);
    expect(barOnDay(task, columns[9])).toBe(false);
    expect(barOnDay(task, columns[5])).toBe(true);
  });
  it("respects a six-day job calendar", () => {
    const cal = new WorkCalendar({
      workDays: [1, 2, 3, 4, 5, 6],
      hoursPerDay: 8,
    });
    expect(
      dayColumns(window, d => cal.isWorkDay(d)).filter(c => c.isWorking)
    ).toHaveLength(18);
  });
  it("draws bars only inside work dates", () => {
    const columns = dayColumns(window);
    expect(barOnDay(task, columns[0])).toBe(true);
    expect(barOnDay(task, columns[5])).toBe(false);
    expect(barOnDay(task, columns[20])).toBe(false);
  });
});
describe("holds and hierarchy", () => {
  const sources = {
    rfis: [
      {
        id: 4,
        projectId: 10,
        linkedTaskId: 1,
        label: "RFI-004",
        title: "Beam connection",
        appKey: "rfi",
        closed: false,
      },
    ],
    drawings: [
      {
        id: 5,
        projectId: 10,
        sequenceTaskId: 1,
        sheetNumber: "E1",
        status: "HOLD",
        holdReason: "Connection pending",
      },
    ],
    loads: [
      {
        id: 6,
        projectId: 10,
        sequenceTaskId: 1,
        loadNumber: "L6",
        needDate: "2026-11-01",
        promisedDate: "2026-11-05",
        receivedDate: null,
        status: "scheduled",
      },
    ],
  };
  it("detects all three hold kinds with actionable reasons and links", () => {
    const holds = detectHolds(task, new Set([1]), sources, "2026-11-07");
    expect(holds.map(h => h.kind)).toEqual(["rfi", "drawing", "load"]);
    expect(holds.every(h => h.href.startsWith("/jobs/10/"))).toBe(true);
    expect(holds[1].reason).toContain("Connection pending");
  });
  it("does not flag closed RFIs, released drawings or healthy loads", () => {
    expect(
      detectHolds(
        task,
        new Set([1]),
        {
          rfis: [{ ...sources.rfis[0], closed: true }],
          drawings: [{ ...sources.drawings[0], status: "REL" }],
          loads: [
            {
              ...sources.loads[0],
              status: "received",
              receivedDate: "2026-10-31",
            },
          ],
        },
        "2026-11-07"
      )
    ).toHaveLength(0);
  });
  it("flags future promises after need dates and shortages", () => {
    for (const load of [
      {
        ...sources.loads[0],
        needDate: "2026-11-20",
        promisedDate: "2026-11-21",
      },
      {
        ...sources.loads[0],
        status: "received_short",
        receivedDate: "2026-10-31",
      },
    ])
      expect(
        detectHolds(
          task,
          new Set([1]),
          { rfis: [], drawings: [], loads: [load] },
          "2026-11-07"
        )[0].kind
      ).toBe("load");
  });
  it("does not disclose holds from another job or unrelated sequence", () => {
    expect(
      detectHolds(
        task,
        new Set([1]),
        {
          rfis: [{ ...sources.rfis[0], projectId: 20 }],
          drawings: [{ ...sources.drawings[0], sequenceTaskId: 9 }],
          loads: [{ ...sources.loads[0], sequenceTaskId: 9 }],
        },
        "2026-11-07"
      )
    ).toHaveLength(0);
  });
  it("treats unlinked RFIs/drawings as job holds, not unassigned loads", () => {
    const holds = detectHolds(
      task,
      new Set([1]),
      {
        rfis: [{ ...sources.rfis[0], linkedTaskId: null }],
        drawings: [{ ...sources.drawings[0], sequenceTaskId: null }],
        loads: [{ ...sources.loads[0], sequenceTaskId: null }],
      },
      "2026-11-07"
    );
    expect(holds).toHaveLength(2);
    expect(holds.every(h => h.scope === "job")).toBe(true);
  });
  it("links ancestors and descendants but not siblings", () => {
    const child = { ...task, id: 2, parentId: 1 };
    const grandchild = { ...task, id: 3, parentId: 2 };
    const sibling = { ...task, id: 4, parentId: 1 };
    expect(
      [...relatedTaskIds(child, [task, child, grandchild, sibling])].sort()
    ).toEqual([1, 2, 3]);
  });
  it("does not loop on malformed hierarchy cycles", () => {
    const a = { ...task, parentId: 2 };
    const b = { ...task, id: 2, parentId: 1 };
    expect([...relatedTaskIds(a, [a, b])].sort()).toEqual([1, 2]);
  });
});
