import { describe, expect, it } from "vitest";
import { startDay, stepHours } from "./TimesheetDay";

const week = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];
const open = week.map(() => false);

describe("phone timesheet", () => {
  it("opens on today when today is in the week", () => {
    expect(startDay(week, "2026-12-02", open)).toBe(2);
  });
  it("opens on the first day that is not closed for another week", () => {
    expect(
      startDay(week, "2026-12-20", [
        true,
        true,
        false,
        false,
        false,
        false,
        false,
      ])
    ).toBe(2);
    expect(
      startDay(
        week,
        "2026-12-20",
        week.map(() => true)
      )
    ).toBe(0);
  });
  it("steps by half hours and stays between 0 and 24", () => {
    expect(stepHours(8, 0.5)).toBe(8.5);
    expect(stepHours(0, -0.5)).toBe(0);
    expect(stepHours(23.75, 0.5)).toBe(24);
    expect(stepHours(7.25, -0.5)).toBe(6.75);
  });
});
