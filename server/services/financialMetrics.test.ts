import { describe, expect, it } from "vitest";
import { financialForecast, postedProduction } from "./financialMetrics";

describe("financial forecast completeness", () => {
  it("does not report cost to date as final cost when no forecast exists", () => {
    expect(financialForecast(null, 120, 1000)).toEqual({
      projectedCost: null,
      projectedMargin: null,
      projectedMarginPct: null,
      remainingCost: null,
    });
  });
  it("keeps an explicitly known zero forecast and calculates margin", () => {
    expect(financialForecast(0, 0, 1000)).toEqual({
      projectedCost: 0,
      projectedMargin: 1000,
      projectedMarginPct: 100,
      remainingCost: 0,
    });
  });
  it("does not hide a forecast below recorded actual costs", () => {
    expect(financialForecast(100, 120, 0)).toEqual({
      projectedCost: 100,
      projectedMargin: -100,
      projectedMarginPct: null,
      remainingCost: -20,
    });
  });
});

describe("posted production basis", () => {
  it("retains small piece quantities rather than applying currency precision to tons", () => {
    expect(
      postedProduction([{ tons: 8 / 2000, pieces: 1 }], 20, 1)
    ).toMatchObject({
      knownTons: 0.004,
      actualTons: 0.004,
      costPerTon: 5000,
      status: "recorded",
    });
  });
  it("sums posted approved tons rather than inferring production from planned tons or percent", () => {
    expect(
      postedProduction(
        [
          { tons: 12, pieces: 4 },
          { tons: 3, pieces: 1 },
        ],
        300,
        30
      )
    ).toMatchObject({
      knownTons: 15,
      actualTons: 15,
      costPerTon: 20,
      laborHoursPerTon: 2,
      status: "recorded",
    });
  });
  it("preserves a known subtotal but withholds total-based ratios for pieces without weight", () => {
    expect(
      postedProduction(
        [
          { tons: 12, pieces: 4 },
          { tons: 0, pieces: 1 },
        ],
        300,
        30
      )
    ).toMatchObject({
      knownTons: 12,
      actualTons: null,
      costPerTon: null,
      laborHoursPerTon: null,
      status: "incomplete_weight",
    });
  });
  it("does not invent zero production when no posted records exist", () => {
    expect(postedProduction([], 300, 30)).toMatchObject({
      actualTons: null,
      costPerTon: null,
      status: "no_records",
    });
  });
  it("retains an explicit zero record without dividing by zero", () => {
    expect(postedProduction([{ tons: 0, pieces: 0 }], 300, 30)).toMatchObject({
      actualTons: 0,
      costPerTon: null,
      status: "recorded",
    });
  });
});
