import { describe, expect, it } from "vitest";
import { civilDateTime, noticeCompliance } from "./notice";

describe("delay notice compliance", () => {
  it("compares notice UTC against Phoenix incident wall time, inclusive at deadline", () => {
    expect(
      noticeCompliance(
        new Date("2026-11-07T17:00:00Z"),
        "2026-11-04",
        "10:00",
        72
      )
    ).toBe(true);
    expect(
      noticeCompliance(
        new Date("2026-11-07T17:00:01Z"),
        "2026-11-04",
        "10:00",
        72
      )
    ).toBe(false);
  });
  it("does not confuse the UTC calendar day with the notice local day", () => {
    expect(civilDateTime(new Date("2026-11-08T02:00:00Z"))).toBe(
      "2026-11-07T19:00:00"
    );
    expect(
      noticeCompliance(
        new Date("2026-11-08T02:00:00Z"),
        "2026-11-04",
        "19:00",
        72
      )
    ).toBe(true);
  });
  it("converts other organization zones rather than hard-coding Phoenix", () => {
    expect(
      noticeCompliance(
        new Date("2026-07-07T16:00:00Z"),
        "2026-07-04",
        "10:00",
        72,
        "America/Denver"
      )
    ).toBe(true);
    expect(
      noticeCompliance(
        new Date("2026-07-07T16:00:00Z"),
        "2026-07-04",
        "09:00",
        72,
        "America/Denver"
      )
    ).toBe(false);
  });
  it("requires notice and valid incident evidence, never declaring missing evidence compliant", () => {
    const now = new Date("2026-11-07T17:00:00Z");
    expect(noticeCompliance(null, "2026-11-04", "10:00", 72)).toBeNull();
    expect(noticeCompliance(now, null, "10:00", 72)).toBeNull();
    expect(noticeCompliance(now, "2026-02-30", "10:00", 72)).toBeNull();
    expect(noticeCompliance(now, "2026-11-04", "25:01", 72)).toBeNull();
    expect(
      noticeCompliance(new Date(NaN), "2026-11-04", "10:00", 72)
    ).toBeNull();
    expect(noticeCompliance(now, "2026-11-08", "10:00", 72)).toBe(false);
  });
  it("uses midnight for date-only incident evidence and validates hours", () => {
    expect(
      noticeCompliance(new Date("2026-11-07T07:00:00Z"), "2026-11-04", null, 72)
    ).toBe(true);
    expect(noticeCompliance(new Date(), "2026-11-04", null, -1)).toBeNull();
  });
});
