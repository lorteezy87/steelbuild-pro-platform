import { describe, expect, it } from "vitest";
import { isMoneyKey, redactMoney } from "./mcpRedact";

describe("money is removed from MCP results", () => {
  it("drops a job's money fields and keeps its schedule and tonnage", () => {
    const job = {
      id: 6,
      code: "26-008",
      name: "Catalina",
      state: "active",
      contractType: "lump_sum",
      contractValue: 1_665_000,
      budget: 1_200_000,
      retainagePct: 10,
      actualCost: 0,
      projectedCost: 1_150_000,
      costHealth: "green",
      costRag: "green",
      earnedValue: 0,
      plannedValue: 0,
      scheduleHealth: "future",
      percentComplete: 0,
      totalTons: 212.5,
      startDate: "2026-12-07",
      cf_budget_code: "05-12",
    };
    expect(redactMoney(job)).toEqual({
      id: 6,
      code: "26-008",
      name: "Catalina",
      state: "active",
      contractType: "lump_sum",
      scheduleHealth: "future",
      percentComplete: 0,
      totalTons: 212.5,
      startDate: "2026-12-07",
      cf_budget_code: "05-12",
    });
  });

  it("reaches nested lists: crew hours keep hours and lose cost and bill", () => {
    const out = redactMoney({
      jobs: [
        {
          code: "25-014",
          entries: [
            {
              worker: "J. Ruiz",
              hours: 8,
              otHours: 2,
              costAmount: 520,
              billAmount: 780,
              costRate: 52,
              billRate: 78,
            },
          ],
          log: { title: "CO-03", costImpact: 12000, scheduleImpactDays: 3 },
        },
      ],
    });
    expect(out).toEqual({
      jobs: [
        {
          code: "25-014",
          entries: [{ worker: "J. Ruiz", hours: 8, otHours: 2 }],
          log: { title: "CO-03", scheduleImpactDays: 3 },
        },
      ],
    });
  });

  it("covers the money names the app uses and spares look-alikes", () => {
    for (const k of [
      "cost",
      "costUsd",
      "budgetCost",
      "budgetVariance",
      "hourlyRate",
      "standbyRate",
      "laborRates",
      "amount",
      "approvedAmount",
      "outstandingAmount",
      "scheduledValue",
      "storedRetainagePct",
      "invoiced",
      "billable",
      "margin",
      "money",
      "coPending",
      "bcOutstanding",
    ])
      expect(isMoneyKey(k), k).toBe(true);
    for (const k of [
      "costCode",
      "value",
      "numValue",
      "tons",
      "plannedTons",
      "hours",
      "effortHours",
      "contractType",
      "percentComplete",
      "status",
      "cf_cost_center",
    ])
      expect(isMoneyKey(k), k).toBe(false);
  });

  it("drops the portfolio's change-order and backcharge totals but keeps its counts and hours", () => {
    expect(
      redactMoney({
        counts: { active: 6 },
        costRag: { green: 4 },
        money: {
          coPending: 12000,
          coApproved: 4000,
          bcOutstanding: 900,
          bcRecovered: 0,
        },
        crewHours: { total: 412 },
      })
    ).toEqual({ counts: { active: 6 }, crewHours: { total: 412 } });
  });

  it("leaves dates, text and plain values alone", () => {
    const d = new Date("2026-12-07T00:00:00Z");
    expect(redactMoney(d)).toBe(d);
    expect(redactMoney("CO for $12,000 pending")).toBe(
      "CO for $12,000 pending"
    );
    expect(redactMoney([1, null, "x"])).toEqual([1, null, "x"]);
  });
});
