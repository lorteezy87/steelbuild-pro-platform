import { describe, expect, it } from "vitest";
import {
  feetAndInches,
  formatLength,
  lengthFromFeet,
  lengthToFeet,
  weightFromTons,
  weightToTons,
} from "./units";
describe("display units", () => {
  it("converts US short tons exactly", () => {
    expect(weightFromTons(1, "lbs")).toBe(2000);
    expect(weightFromTons(1, "tonnes")).toBe(0.90718474);
    for (const unit of ["tons", "lbs", "tonnes"] as const)
      expect(weightToTons(weightFromTons(12.5, unit), unit)).toBeCloseTo(
        12.5,
        10
      );
  });
  it("converts feet to millimetres without changing stored lengths", () => {
    expect(lengthFromFeet(1, "mm")).toBe(304.8);
    expect(lengthToFeet(304.8, "mm")).toBe(1);
    expect(formatLength(12.5, "ft")).toBe("12.5'");
    expect(formatLength(1, "mm")).toBe("305 mm");
  });
  it("rounds to the nearest sixteenth and reduces fractions", () => {
    expect(feetAndInches(12.5)).toBe("12'-6\"");
    expect(feetAndInches(12 + 6.5 / 12)).toBe("12'-6 1/2\"");
    expect(feetAndInches(1 / 192)).toBe("0'-0 1/16\"");
    expect(feetAndInches(11.99 / 12)).toBe("1'-0\"");
    expect(feetAndInches(-0.5)).toBe("-0'-6\"");
    expect(feetAndInches(0)).toBe("0'-0\"");
    expect(feetAndInches(NaN)).toBe("—");
  });
});
