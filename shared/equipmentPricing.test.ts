import { describe, expect, it } from "vitest";
import {
  rentalDays,
  rentalCharge,
  reportLineCost,
  type EquipmentRates,
} from "./equipmentPricing";

const r = (over: Partial<EquipmentRates>): EquipmentRates => ({
  chargeBasis: "hour",
  hourlyRate: 0,
  standbyRate: 0,
  dailyRate: 0,
  weeklyRate: 0,
  monthlyRate: 0,
  quantity: 1,
  ...over,
});

describe("equipment pricing", () => {
  it("counts rental days like a rental house: return day not charged, minimum one", () => {
    expect(rentalDays("2026-11-05", "2026-12-03")).toBe(28); // the live radio booking: one 4-week month
    expect(rentalDays("2026-11-10", "2026-11-10")).toBe(1);
    expect(rentalDays("2026-11-10", "2026-11-09")).toBe(0);
    // To date: days started so far, capped at the term.
    expect(rentalDays("2026-11-05", "2026-12-03", "2026-11-10")).toBe(6);
    expect(rentalDays("2026-11-05", "2026-12-03", "2026-12-20")).toBe(28);
    expect(rentalDays("2026-11-05", "2026-12-03", "2026-11-01")).toBe(0);
    expect(
      rentalCharge(
        r({ chargeBasis: "month", monthlyRate: 117, quantity: 3 }),
        rentalDays("2026-11-05", "2026-12-03")
      )
    ).toEqual({ cost: 351, breakdown: "1 month × 3 units" });
  });

  it("prices daily-report lines by usage basis; rentals are not charged from report hours", () => {
    expect(reportLineCost(r({ hourlyRate: 300, standbyRate: 150 }), 8, 2)).toBe(
      2700
    );
    expect(
      reportLineCost(
        r({ chargeBasis: "day_used", dailyRate: 450, quantity: 2 }),
        3,
        0
      )
    ).toBe(900);
    expect(
      reportLineCost(r({ chargeBasis: "day_used", dailyRate: 450 }), 0, 0)
    ).toBe(0);
    expect(
      reportLineCost(
        r({ chargeBasis: "month", monthlyRate: 117, hourlyRate: 99 }),
        10,
        0
      )
    ).toBe(0);
  });

  it("charges full cycles once started on week / month bases", () => {
    expect(
      rentalCharge(r({ chargeBasis: "week", weeklyRate: 900 }), 8)
    ).toEqual({ cost: 1800, breakdown: "2 weeks" });
    expect(
      rentalCharge(
        r({ chargeBasis: "month", monthlyRate: 117, quantity: 3 }),
        28
      )
    ).toEqual({ cost: 351, breakdown: "1 month × 3 units" });
    expect(
      rentalCharge(
        r({ chargeBasis: "month", monthlyRate: 117, quantity: 3 }),
        29
      )
    ).toEqual({ cost: 702, breakdown: "2 months × 3 units" });
    expect(rentalCharge(r({ chargeBasis: "day", dailyRate: 250 }), 5)).toEqual({
      cost: 1250,
      breakdown: "5 days",
    });
  });

  it("best rate picks the cheapest mix, as a rental house bills", () => {
    const lift = r({
      chargeBasis: "best",
      dailyRate: 300,
      weeklyRate: 800,
      monthlyRate: 2000,
    });
    expect(rentalCharge(lift, 2)).toEqual({ cost: 600, breakdown: "2 days" });
    expect(rentalCharge(lift, 3)).toEqual({ cost: 800, breakdown: "1 week" }); // 3 days (900) costs more than a week
    expect(rentalCharge(lift, 9)).toEqual({
      cost: 1400,
      breakdown: "1 week + 2 days",
    });
    expect(rentalCharge(lift, 20)).toEqual({
      cost: 2000,
      breakdown: "1 month",
    }); // 3 weeks (2400) > a month
    expect(rentalCharge(lift, 30)).toEqual({
      cost: 2600,
      breakdown: "1 month + 2 days",
    });
  });

  it("best rate works with only some rates set", () => {
    expect(
      rentalCharge(r({ chargeBasis: "best", monthlyRate: 117 }), 40)
    ).toEqual({ cost: 234, breakdown: "2 months" });
    expect(
      rentalCharge(
        r({ chargeBasis: "best", weeklyRate: 500, monthlyRate: 1500 }),
        10
      )
    ).toEqual({ cost: 1000, breakdown: "2 weeks" });
  });

  it("refuses to price a rental basis without its rate instead of returning $0", () => {
    expect(rentalCharge(r({ chargeBasis: "month" }), 10)).toEqual({
      cost: null,
      reason: "no monthly rate set",
    });
    expect(rentalCharge(r({ chargeBasis: "best" }), 10)).toMatchObject({
      cost: null,
    });
  });
});
