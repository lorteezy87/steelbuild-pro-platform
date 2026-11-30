import { describe, expect, it } from "vitest";
import {
  lookaheadDays,
  manpowerByDay,
  manpowerByWeek,
  mondayOf,
  parseHeadcount,
} from "./manpower";

describe("manpower look-ahead: days", () => {
  it("starts on the Monday of the week, whatever day is given", () => {
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2026-12-03")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
  });

  it("covers three whole weeks, across a month and year end", () => {
    const days = lookaheadDays("2026-12-23");
    expect(days).toHaveLength(21);
    expect(days[0]).toBe("2026-12-21");
    expect(days[20]).toBe("2027-01-10");
    expect(new Set(days).size).toBe(21);
  });
});

describe("manpower look-ahead: who is left", () => {
  const days = lookaheadDays("2026-11-30");
  const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it("draws each job's need from the people available that day", () => {
    const [monday, tuesday] = manpowerByDay({
      days,
      pool,
      outs: [],
      needs: [
        { projectId: 1, day: days[0], headcount: 6 },
        { projectId: 2, day: days[0], headcount: 3 },
        { projectId: 1, day: days[1], headcount: 6 },
      ],
    });
    expect(monday).toMatchObject({
      available: 10,
      required: 9,
      remaining: 1,
      short: false,
    });
    expect(tuesday).toMatchObject({
      available: 10,
      required: 6,
      remaining: 4,
      short: false,
    });
  });

  it("flags a shortage when jobs ask for more than there are", () => {
    const [monday] = manpowerByDay({
      days,
      pool,
      outs: [],
      needs: [
        { projectId: 1, day: days[0], headcount: 8 },
        { projectId: 2, day: days[0], headcount: 5 },
      ],
    });
    expect(monday).toMatchObject({ required: 13, remaining: -3, short: true });
  });

  it("takes people marked out off that day only, once each, and only if they are in the pool", () => {
    const result = manpowerByDay({
      days,
      pool,
      outs: [
        { userId: 3, day: days[0] },
        { userId: 3, day: days[0] },
        { userId: 4, day: days[0] },
        { userId: 99, day: days[0] },
        { userId: 5, day: days[2] },
      ],
      needs: [{ projectId: 1, day: days[0], headcount: 9 }],
    });
    expect(result[0]).toMatchObject({
      pool: 10,
      out: 2,
      available: 8,
      remaining: -1,
      short: true,
    });
    expect(result[1]).toMatchObject({ out: 0, available: 10 });
    expect(result[2]).toMatchObject({ out: 1, available: 9 });
  });

  it("is exactly covered, not short, when need equals who is available", () => {
    const [monday] = manpowerByDay({
      days,
      pool,
      outs: [],
      needs: [{ projectId: 1, day: days[0], headcount: 10 }],
    });
    expect(monday).toMatchObject({ remaining: 0, short: false });
  });

  it("counts needs on jobs the viewer cannot see, so the total is the company's", () => {
    const [monday] = manpowerByDay({
      days,
      pool,
      outs: [],
      needs: [{ projectId: 1, day: days[0], headcount: 6 }],
      otherRequired: { [days[0]]: 5 },
    });
    expect(monday).toMatchObject({ required: 11, remaining: -1, short: true });
  });

  it("with nobody in the pool, any need is a shortage and no need is not", () => {
    const result = manpowerByDay({
      days,
      pool: [],
      outs: [],
      needs: [{ projectId: 1, day: days[0], headcount: 2 }],
    });
    expect(result[0]).toMatchObject({
      available: 0,
      remaining: -2,
      short: true,
    });
    expect(result[1]).toMatchObject({
      available: 0,
      remaining: 0,
      short: false,
    });
  });
});

describe("manpower look-ahead: week summaries", () => {
  it("reports the short days, the worst day and the peak need of each week", () => {
    const days = lookaheadDays("2026-11-30");
    const weeks = manpowerByWeek(
      manpowerByDay({
        days,
        pool: [1, 2, 3, 4, 5],
        outs: [],
        needs: [
          { projectId: 1, day: days[0], headcount: 6 },
          { projectId: 1, day: days[2], headcount: 9 },
          { projectId: 1, day: days[8], headcount: 4 },
        ],
      })
    );
    expect(weeks).toEqual([
      {
        start: days[0],
        shortDays: 2,
        worstShort: 4,
        worstDay: days[2],
        peakRequired: 9,
      },
      {
        start: days[7],
        shortDays: 0,
        worstShort: 0,
        worstDay: null,
        peakRequired: 4,
      },
      {
        start: days[14],
        shortDays: 0,
        worstShort: 0,
        worstDay: null,
        peakRequired: 0,
      },
    ]);
  });
});

describe("manpower look-ahead: typed headcount", () => {
  it("accepts whole numbers 0 to 500, blank as empty, and nothing else", () => {
    expect(parseHeadcount("")).toBeNull();
    expect(parseHeadcount("  ")).toBeNull();
    expect(parseHeadcount("0")).toBe(0);
    expect(parseHeadcount("12")).toBe(12);
    expect(parseHeadcount("500")).toBe(500);
    expect(parseHeadcount("501")).toBeUndefined();
    expect(parseHeadcount("2.5")).toBeUndefined();
    expect(parseHeadcount("-1")).toBeUndefined();
    expect(parseHeadcount("six")).toBeUndefined();
  });
});
