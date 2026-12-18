import { describe, expect, it } from "vitest";
import {
  dedupeKey,
  isSnoozed,
  jobHealth,
  queues,
  severityRose,
  snoozeChoices,
  previousWeekday,
  scoreFinding,
  sortItems,
  summaryLine,
} from "./agents";

describe("agents", () => {
  it("writes the opening line in plain counts", () => {
    expect(summaryLine({ carriedOut: 12, needsYou: 1, risks: 3 })).toBe(
      "In the last day the agents carried out 12 things you approved. 1 proposal needs your decision. They are watching 3 risks."
    );
    expect(summaryLine({ carriedOut: 0, needsYou: 0, risks: 0 })).toBe(
      "Nothing approved was carried out in the last day. Nothing needs your decision. No risks are open."
    );
  });

  it("rates a job by its worst open finding", () => {
    expect(
      jobHealth(
        [1, 2, 3],
        [
          { projectId: 1, severity: "medium" },
          { projectId: 1, severity: "high" },
          { projectId: 2, severity: "low" },
          { projectId: null, severity: "high" },
          { projectId: 9, severity: "high" },
        ]
      )
    ).toEqual({ at_risk: 1, watch: 1, healthy: 1 });
  });

  it("finds the last workday before today", () => {
    expect(previousWeekday("2026-12-09")).toBe("2026-12-08");
    expect(previousWeekday("2026-12-07")).toBe("2026-12-04");
    expect(previousWeekday("2026-12-06")).toBe("2026-12-04");
  });

  it("orders by score, then need-by date, then severity", () => {
    const row = (
      id: number,
      needBy: string | null,
      severity: "high" | "low",
      score = 50
    ) => ({
      id,
      needBy,
      severity,
      score,
      firstSeenAt: "2026-12-01T00:00:00Z",
    });
    expect(
      sortItems([
        row(1, null, "high"),
        row(2, "2026-12-10", "low"),
        row(3, "2026-12-10", "high"),
        row(4, "2026-12-09", "low"),
        row(5, null, "low", 90),
      ]).map(r => r.id)
    ).toEqual([5, 4, 3, 2, 1]);
  });

  it("ranks critical-path work above money, and money above nothing", () => {
    const critical = scoreFinding({
      severity: "medium",
      floatDays: 0,
      critical: true,
      dollarsAtRisk: null,
    });
    const money = scoreFinding({
      severity: "medium",
      floatDays: 30,
      critical: false,
      dollarsAtRisk: 250_000,
    });
    const plain = scoreFinding({
      severity: "medium",
      floatDays: null,
      critical: false,
      dollarsAtRisk: null,
    });
    expect(critical.score).toBe(60);
    expect(critical.reasons).toContain("on the critical path");
    expect(money.score).toBe(35 + 15);
    expect(money.reasons).toContain("$250,000 at risk");
    expect(plain.score).toBe(35);
    expect(
      scoreFinding({
        severity: "high",
        floatDays: 4,
        critical: false,
        dollarsAtRisk: 9_000,
      })
    ).toEqual({
      score: 60 + 15 + 12,
      reasons: ["high severity", "4 days of float", "$9,000 at risk"],
    });
  });

  it("keys a finding by agent, rule and subject", () => {
    expect(
      dedupeKey("crew", { rule: "no_hours", subject: "u5:2026-12-07" })
    ).toBe("crew:no_hours:u5:2026-12-07");
  });

  it("offers snooze days that are always after today", () => {
    // 2026-12-09 is a Wednesday.
    expect(snoozeChoices("2026-12-09")).toEqual([
      { label: "Tomorrow", until: "2026-12-10" },
      { label: "In 3 days", until: "2026-12-12" },
      { label: "Next Monday", until: "2026-12-14" },
    ]);
    // On a Monday, next Monday is a week out, not today.
    expect(snoozeChoices("2026-12-14")[2].until).toBe("2026-12-21");
    // On a Sunday it is the next day.
    expect(snoozeChoices("2026-12-13")[2].until).toBe("2026-12-14");
  });

  it("treats a card as snoozed until its day, and back on that day", () => {
    expect(isSnoozed({ snoozedUntil: null }, "2026-12-09")).toBe(false);
    expect(isSnoozed({ snoozedUntil: "2026-12-10" }, "2026-12-09")).toBe(true);
    expect(isSnoozed({ snoozedUntil: "2026-12-09" }, "2026-12-09")).toBe(false);
    expect(isSnoozed({ snoozedUntil: "2026-12-01" }, "2026-12-09")).toBe(false);
  });

  it("knows when a finding got worse", () => {
    expect(severityRose("medium", "high")).toBe(true);
    expect(severityRose("low", "medium")).toBe(true);
    expect(severityRose("high", "high")).toBe(false);
    expect(severityRose("high", "medium")).toBe(false);
  });

  it("sorts what a person sees into needs you, watching and snoozed", () => {
    const base = {
      status: "open" as const,
      snoozedUntil: null,
      actionLabel: "Remind 2 people",
      canDecide: true,
      assignedUserId: null,
      assignedToMe: false,
    };
    const items = [
      { id: 1, ...base },
      // A risk with no action is watched.
      { id: 2, ...base, actionLabel: null },
      // Someone else decides it.
      { id: 3, ...base, canDecide: false },
      // Handed to someone else: watched, not waiting on this person.
      { id: 4, ...base, assignedUserId: 12 },
      // Handed to this person.
      { id: 5, ...base, assignedUserId: 7, assignedToMe: true },
      // Snoozed until tomorrow.
      { id: 6, ...base, snoozedUntil: "2026-12-10" },
      // Snooze day reached: back in the queue.
      { id: 7, ...base, snoozedUntil: "2026-12-09" },
      // Decided and cleared rows are in none of the queues.
      { id: 8, ...base, status: "dismissed" as const },
      { id: 9, ...base, status: "failed" as const },
    ];
    const q = queues(items, "2026-12-09");
    expect(q.needsYou.map(i => i.id)).toEqual([1, 5, 7, 9]);
    expect(q.risks.map(i => i.id)).toEqual([2, 3, 4]);
    expect(q.snoozed.map(i => i.id)).toEqual([6]);
    expect(q.open.map(i => i.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 9]);
  });
});
