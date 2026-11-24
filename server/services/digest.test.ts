import { describe, expect, it } from "vitest";
import { digestContent, digestTiming } from "./digest";
describe("daily digest timing", () => {
  const digest = { enabled: true, hour: 6 };
  it("uses the user's local day at the hour boundary", () => {
    expect(
      digestTiming(new Date("2026-11-05T12:59:59Z"), digest, "America/Phoenix")
    ).toMatchObject({ day: "2026-11-05", due: false });
    expect(
      digestTiming(new Date("2026-11-05T13:00:00Z"), digest, "America/Phoenix")
    ).toMatchObject({ day: "2026-11-05", due: true });
  });
  it("falls back to org zone and catches up after an outage", () => {
    expect(
      digestTiming(
        new Date("2026-11-06T00:00:00Z"),
        digest,
        "",
        "America/Phoenix"
      )
    ).toMatchObject({ day: "2026-11-05", due: true, zone: "America/Phoenix" });
    expect(
      digestTiming(new Date("2026-11-06T00:00:00Z"), digest, "bad/zone", "bad")
        .zone
    ).toBe("America/Phoenix");
    expect(
      digestTiming(
        new Date("2026-11-05T13:00:00Z"),
        { enabled: false, hour: 6 },
        "UTC"
      ).due
    ).toBe(false);
  });
  it("handles midnight and date-line zones", () => {
    expect(
      digestTiming(
        new Date("2026-11-05T07:00:00Z"),
        { enabled: true, hour: 0 },
        "America/Phoenix"
      )
    ).toMatchObject({ day: "2026-11-05", due: true });
    expect(
      digestTiming(
        new Date("2026-11-05T12:00:00Z"),
        digest,
        "Pacific/Kiritimati"
      )
    ).toMatchObject({ day: "2026-11-06", due: false });
  });
  it("catches nonexistent spring hours and gives repeated fall hours the same claim day", () => {
    expect(
      digestTiming(
        new Date("2026-03-08T07:05:00Z"),
        { enabled: true, hour: 2 },
        "America/New_York"
      ).due
    ).toBe(true);
    const a = digestTiming(
      new Date("2026-11-01T05:05:00Z"),
      { enabled: true, hour: 1 },
      "America/New_York"
    );
    const b = digestTiming(
      new Date("2026-11-01T06:05:00Z"),
      { enabled: true, hour: 1 },
      "America/New_York"
    );
    expect(a).toEqual(b);
  });
  it("counts exact and legacy kinds with a few titles", () => {
    const body = digestContent([
      { title: "Assigned: Task", link: "/jobs/1" },
      { title: "RFI due", link: "/jobs/1/logs/rfi/1", kind: "rfi_due" },
      { title: "A note", link: null },
    ]);
    expect(body).toContain("3 unread updates");
    expect(body).toContain("Assignments: 1");
    expect(body).toContain("RFI response due: 1");
    expect(body).toContain("Other updates: 1");
    expect(digestContent([])).toContain("No unread updates");
  });
});
