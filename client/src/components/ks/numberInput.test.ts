import { describe, expect, it } from "vitest";
import { parseNumberText } from "./Controls";

describe("number box parsing", () => {
  it("reads prices the way people type them", () => {
    expect(parseNumberText("$1,250.50")).toBe(1250.5);
    expect(parseNumberText(" 117 ")).toBe(117);
    expect(parseNumberText("117.")).toBe(117);
    expect(parseNumberText(".5")).toBe(0.5);
    expect(parseNumberText("-3")).toBe(-3);
  });
  it("treats empty as null and junk as invalid", () => {
    expect(parseNumberText("")).toBeNull();
    expect(parseNumberText("$")).toBeNull();
    expect(parseNumberText(".")).toBeNull();
    expect(Number.isNaN(parseNumberText("12a"))).toBe(true);
    expect(Number.isNaN(parseNumberText("1.2.3"))).toBe(true);
  });
});
