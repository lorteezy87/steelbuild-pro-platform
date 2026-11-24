import { describe, expect, it } from "vitest";
import { offlineWorkDate } from "./dates";
describe("offline organization work date", () => {
  it("uses the previous Phoenix day after UTC midnight", () => {
    expect(
      offlineWorkDate("America/Phoenix", new Date("2026-11-10T01:00:00Z"))
    ).toBe("2026-11-09");
  });
  it("uses the next calendar date for a zone east of UTC", () => {
    expect(
      offlineWorkDate("Asia/Tokyo", new Date("2026-11-09T23:00:00Z"))
    ).toBe("2026-11-10");
  });
});
