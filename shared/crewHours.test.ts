import { describe, expect, it } from "vitest";
import {
  crewFingerprint,
  diffCrew,
  entriesToLines,
  hoursByWorkerDay,
  linesToCells,
  parseHours,
  type CrewEntry,
} from "./crewHours";

const DAYS = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];
const CODES = { regularId: 1, overtimeId: 2 };
const week = (...values: number[]) => DAYS.map((_, i) => values[i] ?? 0);

describe("crew hours: lines and entries", () => {
  it("turns each non-zero number into one entry with the right code", () => {
    const cells = linesToCells(
      [{ userId: 7, projectId: 3, st: week(8, 8), ot: week(2) }],
      DAYS,
      CODES
    );
    expect(cells).toEqual([
      {
        userId: 7,
        projectId: 3,
        entryDate: "2026-11-30",
        timeCodeId: 1,
        hours: 8,
      },
      {
        userId: 7,
        projectId: 3,
        entryDate: "2026-11-30",
        timeCodeId: 2,
        hours: 2,
      },
      {
        userId: 7,
        projectId: 3,
        entryDate: "2026-12-01",
        timeCodeId: 1,
        hours: 8,
      },
    ]);
  });

  it("round-trips: entries back to the same lines", () => {
    const lines = [
      { userId: 7, projectId: 3, st: week(8, 8, 0, 4.5), ot: week(2) },
      { userId: 7, projectId: 4, st: week(0, 0, 8), ot: week() },
      { userId: 9, projectId: 3, st: week(10), ot: week(0, 1.25) },
    ];
    const entries = linesToCells(lines, DAYS, CODES).map((c, i) => ({
      ...c,
      id: i + 1,
    }));
    expect(entriesToLines(entries, DAYS, CODES)).toEqual(lines);
  });

  it("shows hours under any other code as regular time, and ignores other weeks", () => {
    const entries: CrewEntry[] = [
      {
        id: 1,
        userId: 7,
        projectId: 3,
        entryDate: DAYS[0],
        timeCodeId: 5,
        hours: 3,
      },
      {
        id: 2,
        userId: 7,
        projectId: 3,
        entryDate: DAYS[0],
        timeCodeId: null,
        hours: 1,
      },
      {
        id: 3,
        userId: 7,
        projectId: 3,
        entryDate: "2026-11-29",
        timeCodeId: 1,
        hours: 8,
      },
    ];
    expect(entriesToLines(entries, DAYS, CODES)).toEqual([
      { userId: 7, projectId: 3, st: week(4), ot: week() },
    ]);
  });
});

describe("crew hours: what a save changes", () => {
  const existing: CrewEntry[] = [
    {
      id: 1,
      userId: 7,
      projectId: 3,
      entryDate: DAYS[0],
      timeCodeId: 1,
      hours: 8,
    },
    {
      id: 2,
      userId: 7,
      projectId: 3,
      entryDate: DAYS[0],
      timeCodeId: 2,
      hours: 2,
    },
    {
      id: 3,
      userId: 7,
      projectId: 3,
      entryDate: DAYS[1],
      timeCodeId: 1,
      hours: 8,
    },
  ];

  it("changes nothing when the numbers are the same", () => {
    const same = linesToCells(
      [{ userId: 7, projectId: 3, st: week(8, 8), ot: week(2) }],
      DAYS,
      CODES
    );
    expect(diffCrew(existing, same)).toEqual({
      create: [],
      update: [],
      remove: [],
    });
  });

  it("creates, updates and removes only the cells that differ", () => {
    const next = linesToCells(
      [{ userId: 7, projectId: 3, st: week(10, 0, 6), ot: week(2) }],
      DAYS,
      CODES
    );
    const diff = diffCrew(existing, next);
    expect(diff.update).toEqual([{ entry: existing[0], hours: 10 }]);
    expect(diff.remove).toEqual([existing[2]]);
    expect(diff.create).toEqual([
      { userId: 7, projectId: 3, entryDate: DAYS[2], timeCodeId: 1, hours: 6 },
    ]);
  });

  it("removes everything when the lines are gone", () => {
    expect(diffCrew(existing, []).remove).toHaveLength(3);
  });

  it("adds up two lines for the same worker and job instead of dropping one", () => {
    const doubled = linesToCells(
      [
        { userId: 7, projectId: 3, st: week(4), ot: week() },
        { userId: 7, projectId: 3, st: week(4), ot: week() },
      ],
      DAYS,
      CODES
    );
    const diff = diffCrew([existing[0]], doubled);
    expect(diff).toEqual({ create: [], update: [], remove: [] });
  });

  it("keeps one entry and removes the spare when storage holds a duplicate", () => {
    const duplicate = { ...existing[0], id: 99 };
    const diff = diffCrew(
      [existing[0], duplicate],
      [{ userId: 7, projectId: 3, entryDate: DAYS[0], timeCodeId: 1, hours: 8 }]
    );
    expect(diff.remove).toEqual([duplicate]);
    expect(diff.update).toEqual([]);
  });
});

describe("crew hours: guards", () => {
  it("gives the same fingerprint for the same entries in any order, and a new one after a change", () => {
    const a = [
      { id: 1, hours: 8, timeCodeId: 1 },
      { id: 2, hours: 2, timeCodeId: 2 },
    ];
    expect(crewFingerprint(a)).toBe(crewFingerprint([a[1], a[0]]));
    expect(crewFingerprint(a)).not.toBe(
      crewFingerprint([{ ...a[0], hours: 9 }, a[1]])
    );
    expect(crewFingerprint(a)).not.toBe(crewFingerprint([a[0]]));
    expect(crewFingerprint(a)).not.toBe(
      crewFingerprint([{ ...a[0], timeCodeId: 2 }, a[1]])
    );
    expect(crewFingerprint([])).toBe(crewFingerprint([]));
  });

  it("totals hours per worker per day across jobs", () => {
    const totals = hoursByWorkerDay([
      { userId: 7, entryDate: DAYS[0], hours: 8 },
      { userId: 7, entryDate: DAYS[0], hours: 2.5 },
      { userId: 9, entryDate: DAYS[0], hours: 4 },
    ]);
    expect(totals.get(`7:${DAYS[0]}`)).toBe(10.5);
    expect(totals.get(`9:${DAYS[0]}`)).toBe(4);
  });

  it("reads typed hours: blank is zero, quarter hours only, never above 24", () => {
    expect(parseHours("")).toBe(0);
    expect(parseHours(" 8 ")).toBe(8);
    expect(parseHours("7.5")).toBe(7.5);
    expect(parseHours(".25")).toBe(0.25);
    expect(parseHours("24")).toBe(24);
    expect(parseHours("24.25")).toBeUndefined();
    expect(parseHours("8.1")).toBeUndefined();
    expect(parseHours("-2")).toBeUndefined();
    expect(parseHours("8h")).toBeUndefined();
    expect(parseHours("1e1")).toBeUndefined();
  });
});
