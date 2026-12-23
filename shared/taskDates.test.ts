import { describe, expect, it } from "vitest";
import {
  dateFields,
  durationEdit,
  finishEdit,
  startEdit,
  type DateContext,
  type DateTask,
} from "./taskDates";

/** Monday to Friday, no holidays. */
const isWork = (day: string) =>
  ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
const step = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000)
    .toISOString()
    .slice(0, 10);
const addWorkDays = (day: string, n: number) => {
  let d = day;
  for (let left = Math.abs(n); left > 0; ) {
    d = step(d, Math.sign(n));
    if (isWork(d)) left--;
  }
  return d;
};
const c = (over: Partial<DateContext> = {}): DateContext => ({
  today: "2026-12-23",
  floor: "2026-10-21",
  held: false,
  nextWorkDay: day => {
    let d = day;
    while (!isWork(d)) d = step(d, 1);
    return d;
  },
  addWorkDays,
  workDaysThrough: (a, b) => {
    let n = 0;
    for (let d = a; d <= b; d = step(d, 1)) if (isWork(d)) n++;
    return n;
  },
  ...over,
});
const task = (over: Partial<DateTask> = {}): DateTask => ({
  kind: "task",
  schedulingMode: "auto",
  constraintType: "asap",
  constraintDate: null,
  startDate: "2026-12-21",
  finishDate: "2026-12-23",
  durationDays: 3,
  percentComplete: 0,
  actualStart: null,
  actualFinish: null,
  datesTbd: false,
  ...over,
});

describe("typed start", () => {
  it("moves an unlinked task to the day, rolled to a work day", () => {
    expect(startEdit(task(), "2027-01-09", c())).toEqual({
      constraintType: "snet",
      constraintDate: "2027-01-11",
    });
  });
  it("before the job start is held on the day; a later one goes back to a normal constraint", () => {
    expect(startEdit(task(), "2026-10-12", c())).toEqual({
      constraintType: "mso",
      constraintDate: "2026-10-12",
    });
    expect(
      startEdit(
        task({ constraintType: "mso", constraintDate: "2026-10-12" }),
        "2026-11-02",
        c()
      )
    ).toEqual({ constraintType: "snet", constraintDate: "2026-11-02" });
  });
  it("never jumps ahead of links by itself, and keeps a pin that was set on purpose", () => {
    expect(
      startEdit(task(), "2026-10-12", c({ held: true })).constraintType
    ).toBe("snet");
    expect(
      startEdit(
        task({ constraintType: "mso", constraintDate: "2026-12-21" }),
        "2026-12-28",
        c({ held: true })
      ).constraintType
    ).toBe("mso");
  });
  it("on a task set back to 0% clears the actual start that pinned it", () => {
    expect(
      startEdit(task({ actualStart: "2026-12-21" }), "2027-01-11", c())
    ).toEqual({
      constraintType: "snet",
      constraintDate: "2027-01-11",
      actualStart: null,
      status: "not_started",
    });
  });
  it("on a started or finished task corrects the actual start", () => {
    expect(
      startEdit(
        task({ actualStart: "2026-12-21", percentComplete: 50 }),
        "2026-12-14",
        c()
      )
    ).toEqual({ actualStart: "2026-12-14" });
    expect(() =>
      startEdit(
        task({ actualStart: "2026-12-21", percentComplete: 50 }),
        "2027-01-11",
        c()
      )
    ).toThrow(/50% complete/);
  });
  it("moves both dates of a manual task", () => {
    expect(
      startEdit(task({ schedulingMode: "manual" }), "2026-12-28", c())
    ).toEqual({ startDate: "2026-12-28", finishDate: "2026-12-30" });
  });
});

describe("typed finish and days", () => {
  it("changes the duration, back to Friday from a weekend", () => {
    expect(finishEdit(task(), "2026-12-26", c())).toEqual({ durationDays: 5 });
    expect(() => finishEdit(task(), "2026-12-18", c())).toThrow(
      /before the scheduled start/
    );
  });
  it("moves the actual finish of a finished task", () => {
    const done = task({
      percentComplete: 100,
      startDate: "2026-12-14",
      actualStart: "2026-12-14",
      actualFinish: "2026-12-16",
      finishDate: "2026-12-16",
    });
    expect(finishEdit(done, "2026-12-18", c())).toEqual({
      durationDays: 5,
      actualFinish: "2026-12-18",
    });
    expect(durationEdit(done, 2, c())).toEqual({
      durationDays: 2,
      actualFinish: "2026-12-15",
    });
    expect(() => finishEdit(done, "2027-01-08", c())).toThrow(/complete/);
  });
  it("moves a Must-Finish-On date, and places a task that has no dates yet", () => {
    expect(
      finishEdit(task({ constraintType: "mfo" }), "2026-12-30", c())
    ).toEqual({ constraintType: "mfo", constraintDate: "2026-12-30" });
    expect(
      finishEdit(
        task({ startDate: null, finishDate: null, datesTbd: true }),
        "2026-12-30",
        c()
      )
    ).toEqual({
      constraintType: "snet",
      constraintDate: "2026-12-28",
      datesTbd: false,
    });
  });
});

it("undo restores the actual dates and status along with the constraint", () => {
  expect(
    dateFields({
      ...task({ actualStart: "2026-12-21" }),
      status: "in_progress",
    })
  ).toEqual({
    constraintType: "asap",
    constraintDate: null,
    durationDays: 3,
    datesTbd: false,
    actualStart: "2026-12-21",
    actualFinish: null,
    status: "in_progress",
  });
});
