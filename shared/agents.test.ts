import { describe, expect, it } from "vitest";
import {
  dedupeKey,
  jobHealth,
  previousWeekday,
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

  it("orders proposals by need-by date, then severity", () => {
    const row = (
      id: number,
      needBy: string | null,
      severity: "high" | "low"
    ) => ({
      id,
      needBy,
      severity,
      firstSeenAt: "2026-12-01T00:00:00Z",
    });
    expect(
      sortItems([
        row(1, null, "high"),
        row(2, "2026-12-10", "low"),
        row(3, "2026-12-10", "high"),
        row(4, "2026-12-09", "low"),
      ]).map(r => r.id)
    ).toEqual([4, 3, 2, 1]);
  });

  it("keys a finding by agent, rule and subject", () => {
    expect(
      dedupeKey("crew", { rule: "no_hours", subject: "u5:2026-12-07" })
    ).toBe("crew:no_hours:u5:2026-12-07");
  });
});
