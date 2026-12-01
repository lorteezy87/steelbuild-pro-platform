import { describe, expect, it } from "vitest";
import {
  daysBetween,
  funnelRow,
  funnelTotals,
  type FunnelDates,
} from "./funnel";

const none: FunnelDates = {
  signedIn: null,
  firstJob: null,
  secondPerson: null,
  firstDailyReport: null,
  firstApprovedReport: null,
  firstPayApp: null,
};
const trial = {
  id: "acme",
  createdAt: "2026-11-01",
  plan: "trial",
  subscriptionStatus: "none",
};

describe("funnelRow", () => {
  it("reports a company nobody has signed in to as stuck at the first step", () => {
    const row = funnelRow(trial, none, "2026-11-11");
    expect(row.reached).toBeNull();
    expect(row.stuckAt).toBe("signedIn");
    expect(row.daysToFirstReport).toBeNull();
    expect(row.daysSinceProgress).toBe(10);
  });

  it("names the furthest step reached and the first one missing", () => {
    const row = funnelRow(
      trial,
      {
        ...none,
        signedIn: "2026-11-01",
        firstJob: "2026-11-02",
        firstDailyReport: "2026-11-05",
      },
      "2026-11-12"
    );
    // A daily report was turned in before a second person signed in: steps are judged one by one.
    expect(row.reached).toBe("firstDailyReport");
    expect(row.stuckAt).toBe("secondPerson");
    expect(row.daysToFirstReport).toBe(4);
    expect(row.daysSinceProgress).toBe(7);
  });

  it("counts a company as paying only on a bought plan with a live subscription", () => {
    const all: FunnelDates = {
      signedIn: "2026-11-01",
      firstJob: "2026-11-01",
      secondPerson: "2026-11-02",
      firstDailyReport: "2026-11-03",
      firstApprovedReport: "2026-11-04",
      firstPayApp: "2026-11-20",
    };
    expect(funnelRow(trial, all, "2026-12-01").stuckAt).toBe("paying");
    expect(
      funnelRow(
        { ...trial, plan: "team", subscriptionStatus: "canceled" },
        all,
        "2026-12-01"
      ).reached
    ).toBe("firstPayApp");
    const paid = funnelRow(
      { ...trial, plan: "team", subscriptionStatus: "active" },
      all,
      "2026-12-01"
    );
    expect(paid.reached).toBe("paying");
    expect(paid.stuckAt).toBeNull();
    // A hand-set internal company is never revenue.
    expect(
      funnelRow(
        { ...trial, plan: "internal", subscriptionStatus: "active" },
        all,
        "2026-12-01"
      ).reached
    ).toBe("firstPayApp");
  });
});

describe("funnelTotals", () => {
  it("counts companies at each step", () => {
    const totals = funnelTotals([
      { dates: none, paying: false },
      { dates: { ...none, signedIn: "2026-11-01" }, paying: false },
      {
        dates: { ...none, signedIn: "2026-11-01", firstJob: "2026-11-02" },
        paying: true,
      },
    ]);
    expect(totals.signedIn).toBe(2);
    expect(totals.firstJob).toBe(1);
    expect(totals.firstDailyReport).toBe(0);
    expect(totals.paying).toBe(1);
  });
});

describe("daysBetween", () => {
  it("counts whole days across a month end", () => {
    expect(daysBetween("2026-11-28", "2026-12-02")).toBe(4);
  });
});
