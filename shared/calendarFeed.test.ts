import { describe, expect, it } from "vitest";
import { calendarEntries, nextDay } from "./calendarFeed";

const job = { code: "25-014", name: "Madison School" };
const load = (over: object) => ({
  id: 1,
  loadNumber: "001",
  description: "Level 2 columns",
  needDate: "2026-12-10",
  promisedDate: "2026-12-09",
  receivedDate: null,
  status: "scheduled",
  ...over,
});
const mark = (over: object) => ({
  id: 5,
  name: "Top out",
  wbs: "3.9",
  startDate: "2027-01-15",
  finishDate: "2027-01-15",
  percentComplete: 0,
  ...over,
});

describe("what a job puts on a calendar", () => {
  it("puts a delivery on its promised date and names the job", () => {
    const [entry] = calendarEntries(job, [load({})], []);
    expect(entry).toMatchObject({
      type: "delivery",
      id: 1,
      day: "2026-12-09",
      title: "25-014: Load 001 delivery",
    });
    expect(entry.notes).toContain("Needed on site 2026-12-10");
  });

  it("falls back to the need date when nothing is promised, and says so", () => {
    const [entry] = calendarEntries(job, [load({ promisedDate: null })], []);
    expect(entry.day).toBe("2026-12-10");
    expect(entry.notes).toContain("No promised date yet");
  });

  it("leaves off loads already received or cancelled, and anything with no date", () => {
    expect(
      calendarEntries(
        job,
        [
          load({ id: 1, receivedDate: "2026-12-08" }),
          load({ id: 2, status: "received" }),
          load({ id: 3, status: "cancelled" }),
          load({ id: 4, promisedDate: null, needDate: null }),
        ],
        [mark({ id: 6, startDate: null, finishDate: null })]
      )
    ).toEqual([]);
  });

  it("puts open milestones on their date and leaves off finished ones", () => {
    const entries = calendarEntries(
      job,
      [],
      [mark({}), mark({ id: 7, name: "NTP", percentComplete: 100 })]
    );
    expect(entries.map(e => [e.type, e.day, e.title])).toEqual([
      ["milestone", "2027-01-15", "25-014: Top out"],
    ]);
  });

  it("uses the job name when there is no job number", () => {
    const [entry] = calendarEntries(
      { code: null, name: "Canopy" },
      [load({})],
      []
    );
    expect(entry.title).toBe("Canopy: Load 001 delivery");
  });

  it("ends an all-day entry on the next day, across a month and a year", () => {
    expect(nextDay("2026-12-09")).toBe("2026-12-10");
    expect(nextDay("2026-12-31")).toBe("2027-01-01");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
  });
});
