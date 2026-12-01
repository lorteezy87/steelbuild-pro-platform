import { describe, expect, it } from "vitest";
import { dragPreview, startPreview, type BarGesture } from "./barDrag";
import type { GanttTask, WorkCalendar } from "./model";
import type { GestureMode } from "./Timeline";

const calendar: WorkCalendar = {
  hoursPerDay: 8,
  workDays: [1, 2, 3, 4, 5],
  holidays: [{ date: "2026-11-11", name: "Veterans Day" }],
};
const DAY = 20;

// Mon 2026-11-02 to Fri 2026-11-06, 5 work days, 40% done.
const bar = {
  id: 1,
  parentId: null,
  sortOrder: 1,
  isSummary: false,
  kind: "task",
  startDate: "2026-11-02",
  finishDate: "2026-11-06",
  durationDays: 5,
  percentComplete: 40,
} as GanttTask & { startDate: string; finishDate: string };

function gesture(mode: GestureMode, task = bar, summary = false): BarGesture {
  const preview = startPreview(task, mode, 100, 10, summary);
  return { task, mode, pointerId: 1, initialX: 100, moved: true, preview };
}
const at = (g: BarGesture, x: number, linkTargetId: number | null = null) =>
  dragPreview({
    gesture: g,
    x,
    y: 10,
    dayWidth: DAY,
    rangeFirst: "2026-11-02",
    tasks: [bar],
    calendar,
    linkTargetId,
  });

describe("bar drag preview", () => {
  it("starts unchanged at the bar's own dates", () => {
    const p = gesture("move").preview;
    expect(p).toMatchObject({
      start: "2026-11-02",
      finish: "2026-11-06",
      duration: 5,
      changed: false,
      shift: undefined,
    });
    expect(gesture("move", bar, true).preview.shift?.workDays).toBe(0);
  });

  it("moves to the next work day and keeps the duration across a holiday", () => {
    // +5 days lands on Sat 11-07, so the start rolls to Mon 11-09; Wed 11-11 is a holiday.
    const p = at(gesture("move"), 100 + 5 * DAY);
    expect(p.start).toBe("2026-11-09");
    expect(p.finish).toBe("2026-11-16");
    expect(p.changed).toBe(true);
  });

  it("does not report a change for less than half a day", () => {
    expect(at(gesture("move"), 100 + DAY / 3).changed).toBe(false);
  });

  it("stretches by work days from the right edge", () => {
    // Finish dragged from Fri 11-06 to Tue 11-10: Mon and Tue add 2 work days.
    const p = at(gesture("resize"), 100 + 4 * DAY);
    expect(p.duration).toBe(7);
    expect(p.finish).toBe("2026-11-10");
    expect(p.changed).toBe(true);
  });

  it("sets progress from the pointer's place on the bar, 0 to 100", () => {
    // The bar spans 5 calendar days x 20 px from x = 0.
    expect(at(gesture("progress"), 50).percentComplete).toBe(50);
    expect(at(gesture("progress"), -40).percentComplete).toBe(0);
    expect(at(gesture("progress"), 500).percentComplete).toBe(100);
    expect(at(gesture("progress"), 40).changed).toBe(false);
  });

  it("links only to the target it is given", () => {
    expect(at(gesture("link"), 300, 7)).toMatchObject({
      targetId: 7,
      changed: true,
    });
    expect(at(gesture("link"), 300, null).targetId).toBeNull();
  });
});
