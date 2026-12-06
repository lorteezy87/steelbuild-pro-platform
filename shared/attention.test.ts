import { describe, expect, it } from "vitest";
import {
  attentionCounts,
  rankAttention,
  type AttentionInput,
} from "./attention";

const base: AttentionInput = {
  today: "2026-12-05",
  deliveries: [],
  tasks: [],
  notices: [],
  milestones: [],
  rfi: { open15to30: 0, open30plus: 0 },
};

describe("attention queue ranking", () => {
  it("orders by severity, then most overdue, then soonest date", () => {
    const items = rankAttention({
      ...base,
      deliveries: [
        {
          id: 1,
          projectId: 10,
          projectCode: "25-014",
          loadNumber: "001",
          sequenceName: "Level 2",
          fabricatorName: "Acme Fab",
          needDate: "2026-12-01", // 4 days late
          risk: "late",
        },
        {
          id: 2,
          projectId: 10,
          projectCode: "25-014",
          loadNumber: "002",
          sequenceName: "Level 3",
          fabricatorName: "Acme Fab",
          needDate: "2026-11-28", // 7 days late — more overdue, should lead
          risk: "late",
        },
        {
          id: 3,
          projectId: 11,
          projectCode: "26-006",
          loadNumber: "003",
          sequenceName: null,
          fabricatorName: null,
          needDate: "2026-12-10",
          risk: "at_risk", // medium, sits below both late loads
        },
      ],
    });
    expect(items.map(i => i.key)).toEqual(["load-2", "load-1", "load-3"]);
    expect(items[0].severity).toBe("high");
    expect(items[0].overdueDays).toBe(7);
    expect(items[2].severity).toBe("medium");
    expect(items[0].href).toBe("/jobs/10/deliveries/2");
  });

  it("grades notices by the SLA clock and links to the job's delay log", () => {
    const notice = (
      id: number,
      slaStatus: string
    ): AttentionInput["notices"][number] => ({
      id,
      projectId: 10,
      projectCode: "25-014",
      title: `Delay ${id}`,
      label: `DN-00${id}`,
      slaStatus,
      slaDue: "2026-12-04",
    });
    const items = rankAttention({
      ...base,
      notices: [notice(1, "ok"), notice(2, "delayed"), notice(3, "at_risk")],
    });
    expect(items.map(i => i.severity)).toEqual(["high", "medium", "low"]);
    expect(items[0].key).toBe("notice-2");
    expect(items[0].href).toBe("/jobs/10/logs/delay/2");
    expect(items[0].detail).toContain("notice window passed");
  });

  it("blocks outrank critical slips outrank ordinary slips", () => {
    const task = (
      id: number,
      health: "delayed" | "at_risk" | "blocked",
      isCritical: boolean
    ): AttentionInput["tasks"][number] => ({
      id,
      projectId: 10,
      projectCode: "25-014",
      name: `Task ${id}`,
      wbs: `1.${id}`,
      finishDate: "2026-12-02",
      health,
      isCritical,
    });
    const items = rankAttention({
      ...base,
      tasks: [
        task(1, "delayed", false),
        task(2, "blocked", false),
        task(3, "at_risk", true),
      ],
    });
    expect(items.map(i => i.key)).toEqual(["task-2", "task-3", "task-1"]);
    expect(items[0].kind).toBe("task_blocked");
    expect(items[0].title).toBe("Blocked: Task 2");
    expect(items[2].severity).toBe("low");
  });

  it("rolls RFIs into one link at the oldest bucket present", () => {
    expect(
      rankAttention({ ...base, rfi: { open15to30: 4, open30plus: 2 } })
    ).toEqual([
      expect.objectContaining({
        kind: "rfi_aging",
        severity: "medium",
        title: "2 RFIs open 30+ days",
        href: "/logs/rfi",
      }),
    ]);
    const only15 = rankAttention({
      ...base,
      rfi: { open15to30: 1, open30plus: 0 },
    });
    expect(only15[0].title).toBe("1 RFI open 15+ days");
    expect(only15[0].severity).toBe("low");
    expect(rankAttention(base)).toEqual([]);
  });

  it("milestones with poor health outrank ones merely coming up", () => {
    const ms = (
      id: number,
      health: string
    ): AttentionInput["milestones"][number] => ({
      id,
      projectId: 10,
      projectCode: "25-014",
      name: `MS ${id}`,
      finishDate: "2026-12-12",
      health,
    });
    const items = rankAttention({
      ...base,
      milestones: [ms(1, "on_track"), ms(2, "delayed")],
    });
    expect(items[0].key).toBe("ms-2");
    expect(items[0].severity).toBe("medium");
    expect(items[1].severity).toBe("low");
  });

  it("counts by severity for the heading", () => {
    const items = rankAttention({
      ...base,
      deliveries: [
        {
          id: 1,
          projectId: 10,
          projectCode: "25-014",
          loadNumber: "001",
          sequenceName: null,
          fabricatorName: null,
          needDate: "2026-12-01",
          risk: "late",
        },
      ],
      rfi: { open15to30: 3, open30plus: 0 },
    });
    expect(attentionCounts(items)).toEqual({
      high: 1,
      medium: 0,
      low: 1,
      total: 2,
    });
  });
});
