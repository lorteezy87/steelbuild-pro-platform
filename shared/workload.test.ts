import { describe, expect, it } from "vitest";
import { WorkCalendar } from "../server/engine/calendar";
import {
  byWeek,
  expandAssignments,
  nextDay,
  personLoads,
  type CrewInfo,
  type WorkloadAssignment,
  type WorkloadTask,
} from "./workload";

const fiveByEight = new WorkCalendar({
  workDays: [1, 2, 3, 4, 5],
  hoursPerDay: 8,
});
const sixByTen = new WorkCalendar({
  workDays: [1, 2, 3, 4, 5, 6],
  hoursPerDay: 10,
});

/** Two weeks starting Monday 2026-12-07. */
const days: string[] = [];
for (let d = "2026-12-07"; days.length < 14; d = nextDay(d)) days.push(d);
const idx = (d: string) => days.indexOf(d);

const line = (a: Partial<WorkloadAssignment>): WorkloadAssignment => ({
  userId: null,
  jobRoleId: null,
  equipmentId: null,
  companyId: null,
  crewId: null,
  allocationPct: 100,
  ...a,
});
let nextId = 1;
const task = (t: Partial<WorkloadTask>): WorkloadTask => ({
  id: nextId++,
  name: `Task ${nextId}`,
  projectId: 1,
  projectCode: "26-008",
  startDate: "2026-12-07",
  finishDate: "2026-12-11",
  effortHours: 0,
  percentComplete: 0,
  calendar: fiveByEight,
  assignments: [],
  ...t,
});
const people = (...ids: number[]) =>
  ids.map(userId => ({ userId, calendar: fiveByEight }));

const RAISING: CrewInfo = { id: 10, name: "Raising gang", memberIds: [1, 2] };
const BOLT_UP: CrewInfo = { id: 11, name: "Bolt-up crew", memberIds: [1, 3] };

describe("expandAssignments", () => {
  it("gives every crew member the line's allocation", () => {
    const { people: p, units } = expandAssignments(
      [line({ crewId: 10, allocationPct: 50 })],
      () => [1, 2, 3]
    );
    expect(p.map(x => [x.userId, x.pct])).toEqual([
      [1, 50],
      [2, 50],
      [3, 50],
    ]);
    expect(units).toBe(1.5);
  });

  it("counts a person once when they are on the task directly and through a crew", () => {
    const { people: p, units } = expandAssignments(
      [line({ crewId: 10 }), line({ userId: 1, allocationPct: 50 })],
      () => [1, 2]
    );
    expect(p).toEqual([
      { userId: 1, pct: 100, via: { direct: true, crewIds: [10] } },
      { userId: 2, pct: 100, via: { direct: false, crewIds: [10] } },
    ]);
    expect(units).toBe(2);
  });

  it("counts a person once when two crews on the same task share them", () => {
    const members: Record<number, number[]> = { 10: [1, 2], 11: [1, 3] };
    const { people: p } = expandAssignments(
      [line({ crewId: 10 }), line({ crewId: 11 })],
      id => members[id]
    );
    expect(p.find(x => x.userId === 1)).toEqual({
      userId: 1,
      pct: 100,
      via: { direct: false, crewIds: [10, 11] },
    });
    expect(p).toHaveLength(3);
  });

  it("gives companies and equipment no share of crew effort", () => {
    const { units } = expandAssignments(
      [
        line({ userId: 1 }),
        line({ companyId: 4 }),
        line({ equipmentId: 2 }),
        line({ jobRoleId: 3, allocationPct: 200 }),
      ],
      () => []
    );
    expect(units).toBe(3);
  });
});

describe("personLoads: the three crew scenarios", () => {
  it("flags one person in two crews on overlapping tasks, naming both crews and tasks", () => {
    const steel = task({
      name: "Erect grid A–C",
      startDate: "2026-12-07",
      finishDate: "2026-12-09",
      assignments: [line({ crewId: RAISING.id })],
    });
    const bolt = task({
      name: "Bolt-up grid A–C",
      startDate: "2026-12-08",
      finishDate: "2026-12-10",
      assignments: [line({ crewId: BOLT_UP.id })],
    });
    const loads = personLoads({
      days,
      tasks: [steel, bolt],
      people: people(1, 2, 3),
      crews: [RAISING, BOLT_UP],
    });
    const shared = loads.get(1)!;
    expect(shared.allocated.slice(0, 5)).toEqual([8, 16, 16, 8, 0]);
    expect(shared.conflicts).toHaveLength(1);
    const c = shared.conflicts[0];
    expect([c.from, c.to]).toEqual(["2026-12-08", "2026-12-09"]);
    expect([c.peakHours, c.peakCapacity]).toEqual([16, 8]);
    expect(c.tasks.map(t => [t.name, t.via.crewIds, t.hours])).toEqual([
      ["Erect grid A–C", [RAISING.id], 16],
      ["Bolt-up grid A–C", [BOLT_UP.id], 16],
    ]);
    // Members on only one of the crews are fine.
    expect(loads.get(2)!.conflicts).toEqual([]);
    expect(loads.get(3)!.conflicts).toEqual([]);
  });

  it("does not count a person twice when assigned directly and through a crew", () => {
    const t = task({
      assignments: [line({ crewId: RAISING.id }), line({ userId: 1 })],
    });
    const loads = personLoads({
      days,
      tasks: [t],
      people: people(1, 2),
      crews: [RAISING],
    });
    const p1 = loads.get(1)!;
    expect(byWeek(p1.allocated, 2)).toEqual([40, 0]);
    expect(p1.conflicts).toEqual([]);
    expect(p1.tasks[0].via).toEqual({ direct: true, crewIds: [RAISING.id] });
  });

  it("does not count a person twice on an effort-driven task either", () => {
    // 80 crew-hours, crew of 2 plus one of them again directly: 2 people, 40 h each.
    const t = task({
      effortHours: 80,
      assignments: [line({ crewId: RAISING.id }), line({ userId: 1 })],
    });
    const loads = personLoads({
      days,
      tasks: [t],
      people: people(1, 2),
      crews: [RAISING],
    });
    expect(byWeek(loads.get(1)!.allocated, 2)).toEqual([40, 0]);
    expect(byWeek(loads.get(2)!.allocated, 2)).toEqual([40, 0]);
    expect(loads.get(1)!.conflicts).toEqual([]);
  });

  it("keeps a crew on back-to-back tasks at capacity, not over it", () => {
    const a = task({
      startDate: "2026-12-07",
      finishDate: "2026-12-09",
      assignments: [line({ crewId: RAISING.id })],
    });
    const b = task({
      startDate: "2026-12-10",
      finishDate: "2026-12-11",
      assignments: [line({ crewId: RAISING.id })],
    });
    const loads = personLoads({
      days,
      tasks: [a, b],
      people: people(1, 2),
      crews: [RAISING],
    });
    for (const id of [1, 2]) {
      const l = loads.get(id)!;
      expect(l.allocated.slice(0, 5)).toEqual([8, 8, 8, 8, 8]);
      expect(byWeek(l.allocated, 2)).toEqual([40, 0]);
      expect(l.conflicts).toEqual([]);
    }
  });
});

describe("personLoads: causes of false warnings found in the old weekly math", () => {
  it("uses the person's hours, not the job's, for a 100% assignment on a 6×10 job", () => {
    const t = task({
      calendar: sixByTen,
      startDate: "2026-12-07",
      finishDate: "2026-12-12",
      assignments: [line({ userId: 1 })],
    });
    const l = personLoads({
      days,
      tasks: [t],
      people: people(1),
      crews: [],
    }).get(1)!;
    expect(byWeek(l.allocated, 2)).toEqual([40, 0]);
    expect(l.allocated[idx("2026-12-12")]).toBe(0);
    expect(l.conflicts).toEqual([]);
  });

  it("spreads crew-sized effort over the crew instead of the one named person", () => {
    // 5 men × 5 days × 8 h.
    const solo = task({ effortHours: 200, assignments: [line({ userId: 1 })] });
    const soloLoad = personLoads({
      days,
      tasks: [solo],
      people: people(1),
      crews: [],
    }).get(1)!;
    expect(soloLoad.allocated[0]).toBe(40);
    expect(soloLoad.conflicts).toHaveLength(1);

    const gang: CrewInfo = { id: 12, name: "Gang", memberIds: [1, 2, 3, 4, 5] };
    const crewed = task({
      effortHours: 200,
      assignments: [line({ crewId: gang.id })],
    });
    const loads = personLoads({
      days,
      tasks: [crewed],
      people: people(1, 2, 3, 4, 5),
      crews: [gang],
    });
    for (const id of gang.memberIds) {
      expect(byWeek(loads.get(id)!.allocated, 2)).toEqual([40, 0]);
      expect(loads.get(id)!.conflicts).toEqual([]);
    }
  });

  it("does not let a company line shrink the named crew's share", () => {
    const t = task({
      effortHours: 40,
      assignments: [line({ userId: 1 }), line({ companyId: 9 })],
    });
    const l = personLoads({
      days,
      tasks: [t],
      people: people(1),
      crews: [],
    }).get(1)!;
    expect(byWeek(l.allocated, 2)).toEqual([40, 0]);
  });

  it("joins a conflict across a weekend and splits it at a normal day", () => {
    const long = task({
      startDate: "2026-12-10",
      finishDate: "2026-12-15",
      assignments: [line({ userId: 1 })],
    });
    const other = task({
      startDate: "2026-12-10",
      finishDate: "2026-12-14",
      assignments: [line({ userId: 1 })],
    });
    const l = personLoads({
      days,
      tasks: [long, other],
      people: people(1),
      crews: [],
    }).get(1)!;
    expect(l.conflicts.map(c => [c.from, c.to])).toEqual([
      ["2026-12-10", "2026-12-14"],
    ]);
  });
});
