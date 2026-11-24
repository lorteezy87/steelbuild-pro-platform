import { describe, expect, it } from "vitest";
import { nextRun } from "./nextRun";

describe("weekly and monthly next run", () => {
  it.each([
    ["2026-11-02T06:59:59Z", 1, 0, "2026-11-02T07:00:00.000Z"],
    ["2026-11-02T07:00:00Z", 1, 0, "2026-11-09T07:00:00.000Z"],
    ["2026-11-03T05:59:59Z", 1, 23, "2026-11-03T06:00:00.000Z"],
    ["2026-11-03T06:00:00Z", 1, 23, "2026-11-10T06:00:00.000Z"],
    ["2026-11-07T12:00:00Z", 7, 6, "2026-11-08T13:00:00.000Z"],
  ])(
    "Phoenix weekly after %s, weekday %s hour %s",
    (after, dayOfWeek, hour, expected) => {
      expect(
        nextRun(
          {
            frequency: "weekly",
            dayOfWeek: Number(dayOfWeek),
            hour: Number(hour),
          },
          new Date(after),
          "America/Phoenix"
        ).toISOString()
      ).toBe(expected);
    }
  );
  it.each([
    ["2026-02-28T06:59:59Z", 0, "2026-02-28T07:00:00.000Z"],
    ["2026-02-28T07:00:00Z", 0, "2026-03-28T07:00:00.000Z"],
    ["2026-12-29T06:00:00Z", 23, "2027-01-29T06:00:00.000Z"],
  ])("Phoenix monthly day 28 after %s hour %s", (after, hour, expected) => {
    expect(
      nextRun(
        { frequency: "monthly", dayOfMonth: 28, hour: Number(hour) },
        new Date(after),
        "America/Phoenix"
      ).toISOString()
    ).toBe(expected);
  });
  it("Denver spring DST gap rolls hour 2 forward to 3", () => {
    expect(
      nextRun(
        { frequency: "weekly", dayOfWeek: 7, hour: 2 },
        new Date("2026-03-07T12:00:00Z"),
        "America/Denver"
      ).toISOString()
    ).toBe("2026-03-08T09:00:00.000Z");
  });
  it("Denver autumn ambiguous hour uses first occurrence; never runs twice", () => {
    const timing = { frequency: "weekly", dayOfWeek: 7, hour: 1 };
    expect(
      nextRun(
        timing,
        new Date("2026-10-31T12:00:00Z"),
        "America/Denver"
      ).toISOString()
    ).toBe("2026-11-01T07:00:00.000Z");
    expect(
      nextRun(
        timing,
        new Date("2026-11-01T07:00:00Z"),
        "America/Denver"
      ).toISOString()
    ).toBe("2026-11-08T08:00:00.000Z");
  });
  it("Denver monthly follows summer and winter offsets at hour edges", () => {
    expect(
      nextRun(
        { frequency: "monthly", dayOfMonth: 28, hour: 0 },
        new Date("2026-03-28T05:59:59Z"),
        "America/Denver"
      ).toISOString()
    ).toBe("2026-03-28T06:00:00.000Z");
    expect(
      nextRun(
        { frequency: "monthly", dayOfMonth: 28, hour: 23 },
        new Date("2026-11-01T12:00:00Z"),
        "America/Denver"
      ).toISOString()
    ).toBe("2026-11-29T06:00:00.000Z");
  });
  it.each([
    { frequency: "weekly", hour: -1, dayOfWeek: 1 },
    { frequency: "weekly", hour: 24, dayOfWeek: 1 },
    { frequency: "weekly", hour: 6, dayOfWeek: 0 },
    { frequency: "weekly", hour: 6, dayOfWeek: 8 },
    { frequency: "monthly", hour: 6, dayOfMonth: 29 },
    { frequency: "monthly", hour: 6, dayOfMonth: 0 },
    { frequency: "daily", hour: 6 },
  ])("rejects invalid schedule %j", timing => {
    expect(() => nextRun(timing, new Date("2026-11-07T12:00:00Z"))).toThrow();
  });
  it("rejects invalid zones and invalid after timestamps", () => {
    expect(() =>
      nextRun(
        { frequency: "weekly", dayOfWeek: 1, hour: 0 },
        new Date(),
        "Invalid/Zone"
      )
    ).toThrow();
    expect(() =>
      nextRun({ frequency: "weekly", dayOfWeek: 1, hour: 0 }, new Date(NaN))
    ).toThrow();
  });
});
