import { describe, expect, it } from "vitest";
import { demoLoadChart } from "@shared/lift";
import { parseChartTSV } from "./chartPaste";
describe("actual chart spreadsheet paste", () => {
  it("preserves blank top-left and trailing cells", () => {
    const c = parseChartTSV(
      "\t80\t100\n10\t20,000\t\n30\t12,000\t9,000\n",
      demoLoadChart()
    );
    expect(c.boomLengths).toEqual([80, 100]);
    expect(c.radii).toEqual([10, 30]);
    expect(c.capacities).toEqual([
      [20000, null],
      [12000, 9000],
    ]);
    expect(c.demo).toBe(true);
  });
  it("preserves the final trailing blank capacity", () =>
    expect(
      parseChartTSV(
        "Radius\t80\t100\r\n10\t20000\t10000\r\n30\t12000\t",
        demoLoadChart()
      ).capacities.at(-1)
    ).toEqual([12000, null]));
  it("accepts dash placeholders", () =>
    expect(
      parseChartTSV("R\t80\t100\n10\t-\t—", demoLoadChart()).capacities
    ).toEqual([[null, null]]));
  it.each([
    "R\t80\t100\n30\t1\t2\n10\t1\t2",
    "R\t100\t80\n10\t1\t2",
    "R\t80\t100\n10\t1",
    "R\t80\t100\n10\t-5\t2",
    "R\t80\n10 ft\t1000",
    "invalid",
  ])("rejects invalid spreadsheet %s", text =>
    expect(() => parseChartTSV(text, demoLoadChart())).toThrow()
  );
});
