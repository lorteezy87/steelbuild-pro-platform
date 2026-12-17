import { describe, expect, it } from "vitest";
import {
  evaPlan,
  frozenBaselineEva,
  jobPlannedPercent,
  projectRecomputeOrder,
} from "./recompute";
import { earnedValue } from "../engine/projection";
import { WorkCalendar } from "../engine/calendar";

const edge = (from: number, to: number) => ({
  predecessorProjectId: from,
  successorProjectId: to,
});
describe("project recomputation ordering", () => {
  it("traverses three downstream levels and excludes unrelated jobs", () => {
    expect(
      projectRecomputeOrder(
        [4, 3, 2, 1, 5],
        [edge(1, 2), edge(2, 3), edge(3, 4)],
        [1]
      )
    ).toEqual([1, 2, 3, 4]);
  });
  it("waits for every affected predecessor in a diamond", () => {
    expect(
      projectRecomputeOrder(
        [4, 3, 2, 1],
        [edge(1, 2), edge(1, 3), edge(2, 4), edge(3, 4)],
        [1]
      )
    ).toEqual([1, 2, 3, 4]);
  });
  it("recomputeAll ordering does not depend on database row order", () => {
    expect(projectRecomputeOrder([3, 2, 1], [edge(1, 2), edge(2, 3)])).toEqual([
      1, 2, 3,
    ]);
  });
  it("deduplicates project edges caused by multiple task links", () => {
    expect(projectRecomputeOrder([2, 1], [edge(1, 2), edge(1, 2)])).toEqual([
      1, 2,
    ]);
  });
  it("terminates cyclic graphs with each affected job visited once", () => {
    expect(
      projectRecomputeOrder(
        [3, 2, 1],
        [edge(1, 2), edge(2, 1), edge(2, 3)],
        [1]
      )
    ).toEqual([1, 2, 3]);
  });
  it("ignores same-job and dangling edges, and nonexistent roots", () => {
    expect(projectRecomputeOrder([1], [edge(1, 1), edge(1, 99)], [99])).toEqual(
      []
    );
  });
});

const current = [
  {
    id: 1,
    kind: "task",
    isSummary: false,
    percentComplete: 100,
    durationDays: 80,
    budgetCost: 9000,
    startDate: "2026-12-01",
    finishDate: "2026-12-31",
  },
  {
    id: 2,
    kind: "task",
    isSummary: false,
    percentComplete: 0,
    durationDays: 1,
    budgetCost: 1,
    startDate: "2026-12-01",
    finishDate: "2026-12-31",
  },
  {
    id: 3,
    kind: "task",
    isSummary: false,
    percentComplete: 100,
    durationDays: 1,
    budgetCost: 99000,
    startDate: "2026-12-01",
    finishDate: "2026-12-31",
  },
];
const baseline = {
  budget: 1000,
  taskData: [
    {
      taskId: 1,
      name: "one",
      kind: "task",
      isSummary: false,
      durationDays: 2,
      effortHours: 0,
      budgetCost: 100,
      plannedTons: 0,
      startDate: "2026-01-01",
      finishDate: "2026-01-02",
    },
    {
      taskId: 2,
      name: "two",
      kind: "task",
      isSummary: false,
      durationDays: 8,
      effortHours: 0,
      budgetCost: 900,
      plannedTons: 0,
      startDate: "2026-12-01",
      finishDate: "2026-12-31",
    },
    {
      taskId: 99,
      name: "summary",
      kind: "task",
      isSummary: true,
      durationDays: 30,
      effortHours: 0,
      budgetCost: 1000,
      plannedTons: 0,
      startDate: null,
      finishDate: null,
    },
  ],
};
describe("frozen baseline EVA", () => {
  it("uses frozen BAC, task budgets/durations and baseline leaf membership", () => {
    const plan = evaPlan(current, 99999, baseline, 90);
    expect(plan.budget).toBe(1000);
    expect(plan.tasks.map(t => t.id)).toEqual([1, 2]);
    expect(plan.tasks[0]).toMatchObject({
      durationDays: 2,
      budgetCost: 100,
      plannedStart: "2026-01-01",
    });
    // Earned value runs on the job's one % complete, not a second budget-weighted figure.
    expect(plan.percentComplete).toBe(90);
    const eva = earnedValue(
      plan.tasks,
      plan.budget,
      plan.percentComplete,
      50,
      "2026-06-01",
      new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 })
    );
    expect(eva).toMatchObject({ bac: 1000, pv: 100, ev: 900 });
  });
  it("plans against the baseline dates, weighted like the job's % complete", () => {
    const cal = new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 });
    const rows = [
      // Sequences: 60 t baselined to finish before today, 40 t not started by plan.
      {
        id: 1,
        kind: "sequence",
        isSummary: false,
        durationDays: 5,
        effortHours: 0,
        plannedTons: 60,
        plannedPieces: 0,
        startDate: "2026-12-20",
        finishDate: "2026-12-30",
      },
      {
        id: 2,
        kind: "sequence",
        isSummary: false,
        durationDays: 5,
        effortHours: 0,
        plannedTons: 40,
        plannedPieces: 0,
        startDate: "2026-12-01",
        finishDate: "2026-12-05",
      },
      // A long non-sequence task carries no weight under the tonnage method.
      {
        id: 3,
        kind: "task",
        isSummary: false,
        durationDays: 90,
        effortHours: 0,
        plannedTons: 0,
        plannedPieces: 0,
        startDate: "2026-11-01",
        finishDate: "2026-12-01",
      },
      {
        id: 9,
        kind: "task",
        isSummary: true,
        durationDays: 90,
        effortHours: 0,
        plannedTons: 100,
        plannedPieces: 0,
        startDate: "2026-11-01",
        finishDate: "2027-01-01",
      },
    ];
    const frozen = {
      taskData: [
        {
          taskId: 1,
          name: "s1",
          durationDays: 5,
          effortHours: 0,
          budgetCost: 0,
          plannedTons: 60,
          startDate: "2026-12-01",
          finishDate: "2026-12-05",
        },
        {
          taskId: 2,
          name: "s2",
          durationDays: 5,
          effortHours: 0,
          budgetCost: 0,
          plannedTons: 40,
          startDate: "2027-01-04",
          finishDate: "2027-01-08",
        },
      ],
    };
    expect(jobPlannedPercent(rows, "tonnage", frozen, "2026-12-17", cal)).toBe(
      60
    );
    // Without a baseline the current dates are the plan: s2 finished, s1 not yet started.
    expect(jobPlannedPercent(rows, "tonnage", null, "2026-12-17", cal)).toBe(
      40
    );
    // Duration method: every non-summary task weighted by work days.
    expect(
      jobPlannedPercent(rows, "duration", null, "2026-12-17", cal)
    ).toBeCloseTo(((5 + 90) / 100) * 100);
  });
  it("falls back to current weights only for missing legacy snapshot fields", () => {
    const old = {
      budget: 1,
      taskData: [
        {
          ...baseline.taskData[0],
          budgetCost: undefined as unknown as number,
          durationDays: undefined as unknown as number,
        },
      ],
    };
    expect(evaPlan(current, 2, old).tasks[0]).toMatchObject({
      budgetCost: 9000,
      durationDays: 80,
    });
  });
  it("keeps current progress methods and weights without an active baseline", () => {
    expect(evaPlan(current, 99, null, 90)).toMatchObject({
      budget: 99,
      percentComplete: 90,
    });
    expect(evaPlan(current, 99).tasks[0].budgetCost).toBe(9000);
  });
  it("preserves a valid zero BAC instead of falling back to task budgets", () => {
    const eva = earnedValue(
      [],
      1000,
      10,
      50,
      "2026-06-01",
      new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 })
    );
    expect(frozenBaselineEva(eva, 0)).toMatchObject({
      bac: 0,
      pv: 0,
      ev: 0,
      eac: 0,
      cv: -50,
    });
    expect(frozenBaselineEva(eva)).toBe(eva);
  });
});
