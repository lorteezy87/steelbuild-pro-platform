import { describe, expect, it } from "vitest";
import { WorkCalendar } from "./calendar";
import {
  CPI_SUSPECT_ABOVE,
  earnedValue,
  finalCostEstimate,
  projectHealth,
} from "./projection";

const cal = new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 });

describe("one final-cost number", () => {
  it("EAC equals the projected final cost, even when CPI is built on missing costs", () => {
    // The Dec 17 review: $336K budget, 31.5% erected, only $49K of field cost posted → CPI 2.1+.
    const eva = earnedValue([], 336_000, 31.5, 49_386, "2026-12-17", cal, 53);
    const health = projectHealth(
      {
        active: true,
        today: "2026-12-17",
        deadline: null,
        plannedFinish: null,
        plannedStart: null,
        budget: 336_000,
        actualCost: 49_386,
        percentComplete: 31.5,
        taskProjections: [],
      },
      cal
    );
    expect(eva.cpi!).toBeGreaterThan(CPI_SUSPECT_ABOVE);
    expect(eva.cpiSuspect).toBe(true);
    expect(eva.eac).toBe(336_000);
    expect(health.projectedCost).toBe(eva.eac);
    expect(eva.plannedPercent).toBe(53);
  });
  it("an overrun trend raises both the same way", () => {
    const eva = earnedValue([], 100_000, 50, 70_000, "2026-12-17", cal, 50);
    expect(eva.eac).toBe(140_000);
    expect(finalCostEstimate(100_000, 70_000, 50)).toBe(140_000);
    expect(eva.cpiSuspect).toBe(false);
  });
  it("no budget, no forecast", () => {
    expect(finalCostEstimate(0, 5_000, 40)).toBeNull();
  });
});
