import { describe, expect, it } from "vitest";
import { WorkCalendar, usHolidays } from "./calendar";
import { CycleError, schedule, type SchedTask } from "./scheduler";
import {
  earnedValue,
  projectHealth,
  straightLineCost,
  projectPercent,
  projectTask,
  type HealthTask,
} from "./projection";
import { effectivePrivileges, type SecurityData } from "../security/access";
import { evaluateFormula, validateFormula } from "@shared/formula";
import {
  applyFilters,
  parseApiFilter,
  resolveDateToken,
} from "@shared/filters";

const cal = new WorkCalendar({
  workDays: [1, 2, 3, 4, 5],
  hoursPerDay: 8,
  exceptions: [],
});

const task = (p: Partial<SchedTask> & { id: number }): SchedTask => ({
  parentId: null,
  kind: "task",
  schedulingMode: "auto",
  constraintType: "asap",
  constraintDate: null,
  startDate: null,
  finishDate: null,
  durationDays: 1,
  effortHours: 0,
  actualStart: null,
  actualFinish: null,
  percentComplete: 0,
  allocation: 1,
  ...p,
});

describe("calendar", () => {
  it("skips weekends", () => {
    // 2026-01-02 is a Friday
    expect(cal.addWorkDays("2026-01-02", 1)).toBe("2026-01-05");
    expect(cal.workDaysBetween("2026-01-05", "2026-01-09")).toBe(5);
    expect(cal.nextWorkDay("2026-01-03")).toBe("2026-01-05");
  });
  it("honors holidays", () => {
    const hol = new WorkCalendar({
      workDays: [1, 2, 3, 4, 5],
      hoursPerDay: 8,
      exceptions: usHolidays(2026).map(h => ({
        date: h.date,
        isWorking: false,
      })),
    });
    expect(hol.isWorkDay("2026-07-03")).toBe(false); // July 4 observed (Saturday → Friday)
    expect(hol.addWorkDays("2026-07-02", 1)).toBe("2026-07-06");
  });
});

describe("scheduler", () => {
  it("chains FS with lag and finds the critical path", () => {
    const tasks = [
      task({ id: 1, durationDays: 5 }),
      task({ id: 2, durationDays: 3 }),
      task({ id: 3, durationDays: 2 }),
      task({ id: 4, kind: "milestone", durationDays: 0 }),
    ];
    const deps = [
      { predecessorId: 1, successorId: 3, type: "FS", lagDays: 0 },
      { predecessorId: 2, successorId: 3, type: "FS", lagDays: 1 },
      { predecessorId: 3, successorId: 4, type: "FS", lagDays: 0 },
    ];
    const r = schedule(tasks, deps, cal, "2026-01-05");
    expect(r.get(1)!.finishDate).toBe("2026-01-09");
    expect(r.get(3)!.startDate).toBe("2026-01-12");
    expect(r.get(3)!.finishDate).toBe("2026-01-13");
    expect(r.get(4)!.startDate).toBe("2026-01-13");
    expect(r.get(1)!.isCritical).toBe(true);
    expect(r.get(2)!.isCritical).toBe(false);
    expect(r.get(2)!.totalFloat).toBe(1);
  });

  it("applies SS, FF, constraints and summary rollup", () => {
    const tasks = [
      task({ id: 10, durationDays: 0 }),
      task({ id: 11, parentId: 10, durationDays: 4 }),
      task({
        id: 12,
        parentId: 10,
        durationDays: 2,
        constraintType: "snet",
        constraintDate: "2026-01-14",
      }),
      task({ id: 13, durationDays: 3 }),
    ];
    const deps = [
      { predecessorId: 11, successorId: 13, type: "SS", lagDays: 2 },
    ];
    const r = schedule(tasks, deps, cal, "2026-01-05");
    expect(r.get(13)!.startDate).toBe("2026-01-07");
    expect(r.get(12)!.startDate).toBe("2026-01-14");
    expect(r.get(10)!.isSummary).toBe(true);
    expect(r.get(10)!.startDate).toBe("2026-01-05");
    expect(r.get(10)!.finishDate).toBe("2026-01-15");
  });

  it("reports what set each start, and lets a readiness gate hold a task", () => {
    // 2026-01-05 is a Monday.
    const run = (extra: Partial<SchedTask> = {}) =>
      schedule(
        [
          task({ id: 1, durationDays: 3 }),
          task({ id: 2, durationDays: 2 }),
          task({ id: 3, durationDays: 2, ...extra }),
          task({ id: 9, parentId: null, durationDays: 0 }),
          task({ id: 10, parentId: 9 }),
        ],
        [
          { predecessorId: 1, successorId: 3, type: "FS", lagDays: 0 },
          { predecessorId: 2, successorId: 3, type: "FS", lagDays: 0 },
        ],
        cal,
        "2026-01-05"
      );
    const base = run();
    expect(base.get(1)).toMatchObject({
      startDate: "2026-01-05",
      driver: "start",
    });
    expect(base.get(3)).toMatchObject({
      startDate: "2026-01-08",
      driver: "pred:1:FS:0",
    }); // the longer predecessor drives
    expect(base.get(9)!.driver).toBeNull(); // summary rows have no driver

    // Material forecast Friday 1/16: the task starts the next work day, Monday 1/19, and the gate is the driver.
    const held = run({ holdUntil: "2026-01-16", holdRef: 44 });
    expect(held.get(3)).toMatchObject({
      startDate: "2026-01-19",
      finishDate: "2026-01-20",
      driver: "gate:44",
    });
    // A forecast on a Saturday still means the next work day.
    expect(
      run({ holdUntil: "2026-01-17", holdRef: 44 }).get(3)!.startDate
    ).toBe("2026-01-19");
    // A gate that is earlier than the logic holds nothing.
    expect(run({ holdUntil: "2026-01-06", holdRef: 44 }).get(3)).toMatchObject({
      startDate: "2026-01-08",
      driver: "pred:1:FS:0",
    });
    // Once the task has started, the gate no longer moves it.
    expect(
      run({
        holdUntil: "2026-01-16",
        holdRef: 44,
        actualStart: "2026-01-08",
      }).get(3)
    ).toMatchObject({ startDate: "2026-01-08", driver: "actual" });
    // A later Start-No-Earlier-Than wins over the gate; a manual task ignores both.
    expect(
      run({
        holdUntil: "2026-01-16",
        holdRef: 44,
        constraintType: "snet",
        constraintDate: "2026-01-26",
      }).get(3)
    ).toMatchObject({ startDate: "2026-01-26", driver: "snet" });
    expect(
      run({
        holdUntil: "2026-01-16",
        holdRef: 44,
        schedulingMode: "manual",
        startDate: "2026-01-12",
        finishDate: "2026-01-13",
      }).get(3)
    ).toMatchObject({ startDate: "2026-01-12", driver: "manual" });
    // A held task pushes the job finish and becomes critical.
    expect(held.get(3)!.isCritical).toBe(true);
  });

  it("rejects cycles", () => {
    const tasks = [task({ id: 1 }), task({ id: 2 })];
    const deps = [
      { predecessorId: 1, successorId: 2, type: "FS", lagDays: 0 },
      { predecessorId: 2, successorId: 1, type: "FS", lagDays: 0 },
    ];
    expect(() => schedule(tasks, deps, cal, "2026-01-05")).toThrow(CycleError);
  });

  it("flags FNLT violations", () => {
    const tasks = [
      task({ id: 1, durationDays: 10 }),
      task({
        id: 2,
        durationDays: 2,
        constraintType: "fnlt",
        constraintDate: "2026-01-12",
      }),
    ];
    const r = schedule(
      tasks,
      [{ predecessorId: 1, successorId: 2, type: "FS", lagDays: 0 }],
      cal,
      "2026-01-05"
    );
    expect(r.get(2)!.constraintViolated).toBe(true);
  });
});

const ht = (p: Partial<HealthTask>): HealthTask => ({
  id: 1,
  isSummary: false,
  kind: "sequence",
  status: "in_progress",
  startDate: "2026-01-05",
  finishDate: "2026-01-16",
  durationDays: 10,
  effortHours: 0,
  percentComplete: 0,
  plannedTons: 100,
  erectedTons: 0,
  plannedPieces: 0,
  erectedPieces: 0,
  budgetCost: 0,
  ...p,
});

describe("projection", () => {
  it("projects from tons per day", () => {
    // 5 work days elapsed (Jan 5–9), 50 of 100 tons → on pace to finish Jan 16
    const onPace = projectTask(
      ht({ erectedTons: 50 }),
      "2026-01-09",
      cal,
      true,
      "tonnage"
    );
    expect(onPace.health).toBe("on_track");
    const slow = projectTask(
      ht({ erectedTons: 20 }),
      "2026-01-09",
      cal,
      true,
      "tonnage"
    );
    expect(slow.health).toBe("delayed");
  });
  it("marks overdue and future", () => {
    expect(
      projectTask(ht({ erectedTons: 90 }), "2026-01-20", cal, true, "tonnage")
        .health
    ).toBe("delayed");
    expect(projectTask(ht({}), "2026-01-01", cal, true, "tonnage").health).toBe(
      "future"
    );
    expect(
      projectTask(ht({ erectedTons: 100 }), "2026-01-20", cal, true, "tonnage")
        .health
    ).toBe("done");
  });
  it("computes tonnage percent", () => {
    const p = projectPercent(
      [
        ht({ erectedTons: 30 }),
        ht({ id: 2, plannedTons: 50, erectedTons: 50 }),
      ],
      "tonnage"
    );
    expect(Math.round(p)).toBe(53);
  });
  it("computes cost health and EVA", () => {
    const h = projectHealth(
      {
        active: true,
        today: "2026-01-09",
        deadline: "2026-01-16",
        plannedFinish: "2026-01-16",
        plannedStart: "2026-01-05",
        budget: 100_000,
        actualCost: 60_000,
        percentComplete: 50,
        taskProjections: [],
      },
      cal
    );
    expect(h.projectedCost).toBe(120_000);
    expect(h.costHealth).toBe("overbudget");
    const base = {
      active: true,
      today: "2026-01-09",
      deadline: null,
      plannedFinish: null,
      plannedStart: null,
      taskProjections: [],
    };
    // Early job, little cost booked: never forecasts below budget (was $0 / 100% margin on a live job).
    expect(
      projectHealth(
        { ...base, budget: 300_000, actualCost: 0, percentComplete: 8.8 },
        cal
      ).projectedCost
    ).toBe(300_000);
    expect(
      projectHealth(
        { ...base, budget: 300_000, actualCost: 2_933, percentComplete: 7.7 },
        cal
      ).projectedCost
    ).toBe(300_000);
    // Under budget at 50%: keeps budget, no projected underrun.
    expect(
      projectHealth(
        { ...base, budget: 100_000, actualCost: 30_000, percentComplete: 50 },
        cal
      ).projectedCost
    ).toBe(100_000);
    // Already over budget before 20%: actual cost is the floor.
    expect(
      projectHealth(
        { ...base, budget: 10_000, actualCost: 12_000, percentComplete: 10 },
        cal
      ).projectedCost
    ).toBe(12_000);
    // No budget: no estimate at all, however much progress.
    expect(
      projectHealth(
        { ...base, budget: 0, actualCost: 2_933, percentComplete: 7.7 },
        cal
      ).projectedCost
    ).toBeNull();
    expect(straightLineCost(2_933, 7.7)).toBeNull();
    expect(straightLineCost(60_000, 50)).toBe(120_000);
    const e = earnedValue(
      [
        {
          id: 1,
          kind: "task",
          durationDays: 10,
          budgetCost: 0,
          plannedStart: "2026-01-05",
          plannedFinish: "2026-01-16",
        },
      ],
      100_000,
      40,
      50_000,
      "2026-01-09",
      cal
    );
    expect(e.pv).toBe(50_000);
    expect(e.ev).toBe(40_000);
    expect(e.spi).toBeCloseTo(0.8);
    expect(e.cpi).toBeCloseTo(0.8);
  });
});

describe("permissions", () => {
  const base = (): SecurityData => ({
    userId: 5,
    isAdmin: false,
    accessType: "full",
    roles: new Map([
      [
        1,
        {
          id: 1,
          key: "pm",
          privileges: new Map([
            ["project.view", "grant"],
            ["project.edit", "grant"],
            ["project.financials", "grant"],
          ]),
        },
      ],
      [
        2,
        {
          id: 2,
          key: "nofin",
          privileges: new Map([["project.financials", "deny"]]),
        },
      ],
      [
        3,
        {
          id: 3,
          key: "viewer",
          privileges: new Map([["project.view", "grant"]]),
        },
      ],
    ]),
    assignments: [],
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([
      [100, 7],
      [200, 8],
    ]),
    autoRoleIds: { pm: 1, assignee: 3 },
  });

  it("deny wins across roles", () => {
    const s = base();
    s.assignments = [
      { roleId: 1, scopeType: "workspace", scopeId: 7 },
      { roleId: 2, scopeType: "project", scopeId: 100 },
    ];
    const p = effectivePrivileges(s, 100);
    expect(p.has("project.edit")).toBe(true);
    expect(p.has("project.financials")).toBe(false);
    expect(effectivePrivileges(s, 200).has("project.view")).toBe(false);
  });
  it("auto PM role and access-type caps", () => {
    const s = base();
    s.pmProjectIds.add(200);
    expect(effectivePrivileges(s, 200).has("project.edit")).toBe(true);
    s.accessType = "team_member";
    expect(effectivePrivileges(s, 200).has("project.edit")).toBe(false);
    expect(effectivePrivileges(s, 200).has("project.view")).toBe(true);
    s.accessType = "passive";
    expect(effectivePrivileges(s, 200).size).toBe(0);
  });
});

describe("formula", () => {
  it("evaluates arithmetic, refs, functions", () => {
    const ctx = {
      me: { labor: 1200, equip: 800, material: 0, status: "open" },
      today: "2026-01-10",
    };
    expect(evaluateFormula("me.labor + me.equip + me.material", ctx)).toBe(
      2000
    );
    expect(
      evaluateFormula(
        "me.labor > 1000 and me.status == 'open' ? 'High' : 'Low'",
        ctx
      )
    ).toBe("High");
    expect(evaluateFormula("roundTo(10 / 3, 2)", ctx)).toBe(3.33);
    expect(evaluateFormula("daysBetween('2026-01-01', today())", ctx)).toBe(9);
    expect(validateFormula("me.a +")).not.toBeNull();
  });
});

describe("filters", () => {
  const rows = [
    {
      name: "Steel Erection",
      state: "active",
      budget: 5000,
      finishDate: "2026-01-20",
    },
    { name: "Stairs", state: "draft", budget: 500, finishDate: "2026-03-01" },
  ];
  it("handles API filter syntax and relative dates", () => {
    expect(
      applyFilters(rows, parseApiFilter({ name: "^steel" }), "2026-01-10")
    ).toHaveLength(1);
    expect(
      applyFilters(rows, parseApiFilter({ budget: { gt: 1000 } }), "2026-01-10")
    ).toHaveLength(1);
    expect(
      applyFilters(
        rows,
        parseApiFilter({ state: ["active", "draft"] }),
        "2026-01-10"
      )
    ).toHaveLength(2);
    expect(
      applyFilters(
        rows,
        [{ field: "finishDate", op: "between", value: ["today", "today+30"] }],
        "2026-01-10"
      )
    ).toHaveLength(1);
    expect(resolveDateToken("this_week_start", "2026-01-10")).toBe(
      "2026-01-05"
    );
  });
});
