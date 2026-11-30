import { describe, expect, it } from "vitest";
import { buildRoster, totalsOf } from "./crewRoster";

const days = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];
const workers = [
  { id: 2, name: "Blake", role: "Journeyman", active: true },
  { id: 1, name: "Alex", role: "Foreman", active: true },
  { id: 3, name: "Casey", role: null, active: true },
];
const REG = 10;
const OT = 11;
const entry = (
  userId: number,
  projectId: number,
  day: number,
  hours: number,
  timeCodeId: number | null = REG
) => ({ userId, projectId, timeCodeId, entryDate: days[day], hours });

describe("buildRoster", () => {
  const roster = buildRoster({
    days,
    workers,
    overtimeId: OT,
    entries: [
      entry(1, 100, 0, 8),
      entry(1, 100, 0, 2, OT),
      entry(1, 200, 1, 4),
      entry(1, 100, 1, 4.25),
      entry(2, 200, 0, 7.5, null),
      entry(2, 200, 4, 8, 99),
      // Outside the week, an unknown person and a zero: all ignored.
      { ...entry(1, 100, 0, 8), entryDate: "2026-12-07" },
      entry(9, 100, 0, 8),
      entry(2, 100, 2, 0),
    ],
    elsewhere: [
      { userId: 2, day: days[0], hours: 3 },
      { userId: 9, day: days[0], hours: 3 },
    ],
  });

  it("lists everyone in the register by name, hours or not", () => {
    expect(roster.rows.map(r => r.worker.name)).toEqual([
      "Alex",
      "Blake",
      "Casey",
    ]);
    expect(roster.withHours).toBe(2);
    expect(roster.withoutHours).toBe(1);
    expect(roster.rows[2].total).toBe(0);
    expect(roster.rows[2].days.every(d => d.total === 0)).toBe(true);
  });

  it("totals each day across jobs, with overtime counted inside the day", () => {
    const alex = roster.rows[0];
    expect(alex.days.map(d => d.total)).toEqual([10, 8.25, 0, 0, 0, 0, 0]);
    expect(alex.days[0]).toEqual({ total: 10, overtime: 2, elsewhere: 0 });
    expect(alex).toMatchObject({ regular: 16.25, overtime: 2, total: 18.25 });
    expect(alex.jobs).toEqual([
      { projectId: 100, hours: 14.25 },
      { projectId: 200, hours: 4 },
    ]);
  });

  it("counts uncoded and other codes as regular, and adds other managers' jobs to the day", () => {
    const blake = roster.rows[1];
    expect(blake.days[0]).toEqual({ total: 10.5, overtime: 0, elsewhere: 3 });
    expect(blake).toMatchObject({
      regular: 15.5,
      overtime: 0,
      elsewhere: 3,
      total: 18.5,
    });
    expect(blake.jobs).toEqual([{ projectId: 200, hours: 15.5 }]);
  });

  it("adds the columns up", () => {
    expect(roster.days.map(d => d.total)).toEqual([20.5, 8.25, 0, 0, 8, 0, 0]);
    expect(roster).toMatchObject({
      regular: 31.75,
      overtime: 2,
      elsewhere: 3,
      total: 36.75,
    });
    expect(roster.days.reduce((n, d) => n + d.total, 0)).toBe(roster.total);
  });

  it("re-totals for a filtered set of rows", () => {
    const only = totalsOf([roster.rows[1]], 7);
    expect(only).toMatchObject({ total: 18.5, withHours: 1, withoutHours: 0 });
    expect(only.days[4].total).toBe(8);
  });

  it("with no overtime code, everything is regular", () => {
    const plain = buildRoster({
      days,
      workers,
      overtimeId: null,
      entries: [entry(1, 100, 0, 2, OT), entry(1, 100, 0, 8, null)],
      elsewhere: [],
    });
    expect(plain.rows[0]).toMatchObject({ regular: 10, overtime: 0 });
  });
});
