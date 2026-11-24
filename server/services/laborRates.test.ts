import { describe, expect, it } from "vitest";
import { resolveRate } from "./laborRates";

describe("labor rate resolution", () => {
  const foreman = { costRate: 54, billRate: 90 },
    apprentice = { costRate: 31, billRate: 58 };
  it("prefers the person's own rate", () => {
    expect(
      resolveRate({ costRate: 30, billRate: 53 }, foreman, apprentice)
    ).toEqual({ cost: 30, bill: 53, costSource: "person" });
  });
  it("falls back to the crew-line craft before the profile role (Elliot, 11/09: was $0)", () => {
    expect(
      resolveRate({ costRate: null, billRate: null }, foreman, null)
    ).toEqual({ cost: 54, bill: 90, costSource: "crew_role" });
    expect(
      resolveRate({ costRate: null, billRate: null }, foreman, apprentice).cost
    ).toBe(54);
  });
  it("uses the profile role when the line has no craft", () => {
    expect(
      resolveRate({ costRate: null, billRate: 58 }, null, apprentice)
    ).toEqual({ cost: 31, bill: 58, costSource: "profile_role" });
  });
  it("reports 'none' instead of silently costing zero", () => {
    expect(resolveRate({ costRate: null, billRate: null }, null, null)).toEqual(
      { cost: 0, bill: 0, costSource: "none" }
    );
    expect(
      resolveRate(
        { costRate: 0, billRate: 0 },
        { costRate: 0, billRate: null },
        undefined
      ).costSource
    ).toBe("none");
  });
});
