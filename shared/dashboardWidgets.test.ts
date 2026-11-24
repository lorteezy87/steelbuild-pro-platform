import { describe, expect, it } from "vitest";
import {
  agingBuckets,
  dashboardFiltersSchema,
  dashboardVisible,
  dashboardWidgetSchema,
  dashboardWidgetsSchema,
  inDashboardRange,
  intersectDashboardProjects,
  kpiStatus,
  resolveDashboardRange,
  rfiAgeBucket,
} from "./dashboardWidgets";

describe("dashboard widget validation", () => {
  it("accepts legacy report widgets unchanged", () => {
    const w = { reportId: 10, size: "md", title: "Progress" };
    expect(dashboardWidgetSchema.parse(w)).toEqual(w);
  });
  it("accepts all four widget types and full width", () => {
    const widgets = [
      { id: "a", reportId: 1, size: "sm" },
      { id: "b", type: "builtin", config: { key: "tons" }, size: "lg" },
      {
        id: "c",
        type: "kpi",
        config: { measure: "lateLoads", higherIsBetter: false },
        size: "md",
      },
      {
        id: "d",
        type: "note",
        config: { text: "First line\nSecond line" },
        size: "full",
      },
    ];
    expect(dashboardWidgetsSchema.parse(widgets)).toHaveLength(4);
  });
  it("enforces sixteen widgets", () => {
    const w = { type: "note", size: "sm", config: { text: "" } };
    expect(dashboardWidgetsSchema.safeParse(Array(16).fill(w)).success).toBe(
      true
    );
    expect(dashboardWidgetsSchema.safeParse(Array(17).fill(w)).success).toBe(
      false
    );
  });
  it("rejects duplicate widget IDs", () => {
    expect(
      dashboardWidgetsSchema.safeParse([
        { id: "a", reportId: 1, size: "md" },
        { id: "a", reportId: 2, size: "md" },
      ]).success
    ).toBe(false);
  });
  it("rejects unknown built-in widgets", () => {
    expect(
      dashboardWidgetSchema.safeParse({
        type: "builtin",
        size: "md",
        config: { key: "secret" },
      }).success
    ).toBe(false);
  });
  it("rejects unsupported sizes", () => {
    expect(
      dashboardWidgetSchema.safeParse({ reportId: 1, size: "xl" }).success
    ).toBe(false);
  });
  it("requires a report ID for legacy and explicit report widgets", () => {
    expect(
      dashboardWidgetSchema.safeParse({ type: "report", size: "md" }).success
    ).toBe(false);
    expect(dashboardWidgetSchema.safeParse({ size: "md" }).success).toBe(false);
  });
  it("requires exactly one KPI source", () => {
    for (const config of [{}, { measure: "openRfis", reportId: 2 }])
      expect(
        dashboardWidgetSchema.safeParse({ type: "kpi", size: "sm", config })
          .success
      ).toBe(false);
    expect(
      dashboardWidgetSchema.safeParse({
        type: "kpi",
        size: "sm",
        config: { reportId: 2 },
      }).success
    ).toBe(true);
  });
  it("bounds note length without interpreting HTML", () => {
    const note = (text: string) => ({
      type: "note",
      size: "full",
      config: { text },
    });
    expect(
      dashboardWidgetSchema.parse(note("<script>hello</script>\ntext"))
    ).toMatchObject({ config: { text: "<script>hello</script>\ntext" } });
    expect(
      dashboardWidgetSchema.safeParse(note("a".repeat(4000))).success
    ).toBe(true);
    expect(
      dashboardWidgetSchema.safeParse(note("a".repeat(4001))).success
    ).toBe(false);
  });
  it("validates finite KPI targets and amber bands", () => {
    const make = (target: number, amberPct: number) => ({
      type: "kpi",
      size: "sm",
      config: { measure: "openRfis", target, amberPct },
    });
    expect(dashboardWidgetSchema.safeParse(make(Infinity, 10)).success).toBe(
      false
    );
    expect(dashboardWidgetSchema.safeParse(make(1, 101)).success).toBe(false);
    expect(dashboardWidgetSchema.safeParse(make(1, -1)).success).toBe(false);
  });
});

describe("KPI threshold status", () => {
  it.each([
    [100, "green"],
    [110, "green"],
    [95, "amber"],
    [90, "amber"],
    [89, "red"],
  ] as const)("higher is better: %s → %s", (value, status) =>
    expect(kpiStatus(value, 100, true, 10)).toBe(status)
  );
  it.each([
    [100, "green"],
    [90, "green"],
    [105, "amber"],
    [110, "amber"],
    [111, "red"],
  ] as const)("lower is better: %s → %s", (value, status) =>
    expect(kpiStatus(value, 100, false, 10)).toBe(status)
  );
  it("handles a zero target without an artificial amber band", () => {
    expect(kpiStatus(0, 0, false)).toBe("green");
    expect(kpiStatus(1, 0, false)).toBe("red");
    expect(kpiStatus(-1, 0, true)).toBe("red");
  });
  it("handles negative targets with absolute percentage tolerance", () => {
    expect(kpiStatus(-105, -100, true, 10)).toBe("amber");
    expect(kpiStatus(-115, -100, true, 10)).toBe("red");
  });
  it("does not imply status for unavailable/nonfinite numbers or no target", () => {
    expect(kpiStatus(null, 1)).toBe("neutral");
    expect(kpiStatus(NaN, 1)).toBe("neutral");
    expect(kpiStatus(1)).toBe("neutral");
    expect(kpiStatus(1, Infinity)).toBe("neutral");
  });
});

describe("RFI aging", () => {
  it.each([
    [0, 0],
    [7, 0],
    [8, 1],
    [14, 1],
    [15, 2],
    [30, 2],
    [31, 3],
    [400, 3],
  ])("buckets day %s correctly", (days, bucket) =>
    expect(rfiAgeBucket(days)).toBe(bucket)
  );
  it("computes ages from civil dates rather than local timezone", () => {
    expect(
      agingBuckets(
        [
          "2026-11-07",
          "2026-10-31",
          "2026-10-30",
          "2026-10-24",
          "2026-10-23",
          "2026-10-08",
          "2026-10-07",
        ],
        "2026-11-07"
      ).map(b => b.value)
    ).toEqual([2, 2, 2, 1]);
  });
  it("ignores invalid dates and clamps future creation dates to zero", () =>
    expect(
      agingBuckets(["invalid", "2026-11-08"], "2026-11-07").map(b => b.value)
    ).toEqual([1, 0, 0, 0]));
});

describe("dashboard filters", () => {
  const workspaces = new Map([
    [1, 10],
    [2, 10],
    [3, 20],
  ]);
  it("intersects untrusted job IDs with visible projects", () =>
    expect(intersectDashboardProjects([1, 2], [2, 3, 999])).toEqual([2]));
  it("preserves explicit empty selection", () =>
    expect(intersectDashboardProjects([1, 2], [])).toEqual([]));
  it("defaults only to visible projects", () =>
    expect(intersectDashboardProjects([1, 2])).toEqual([1, 2]));
  it("intersects workspace and project filters", () =>
    expect(
      intersectDashboardProjects([1, 2, 3], [2, 3], 10, workspaces)
    ).toEqual([2]));
  it("deduplicates project IDs", () =>
    expect(intersectDashboardProjects([1, 1, 2], [1, 1])).toEqual([1]));
  it("unknown workspace is an empty result, never a fallback", () =>
    expect(
      intersectDashboardProjects([1, 2], undefined, 99, workspaces)
    ).toEqual([]));
  it("validates real date values and custom range", () => {
    expect(
      dashboardFiltersSchema.safeParse({
        range: { preset: "custom", from: "2026-02-30", to: "2026-03-01" },
      }).success
    ).toBe(false);
    expect(
      dashboardFiltersSchema.safeParse({
        range: { preset: "custom", from: "2026-11-07", to: "2026-11-06" },
      }).success
    ).toBe(false);
    expect(
      dashboardFiltersSchema.safeParse({ range: { preset: "custom" } }).success
    ).toBe(false);
    expect(
      dashboardFiltersSchema.safeParse({
        range: { preset: "custom", from: "2024-02-29", to: "2024-03-01" },
      }).success
    ).toBe(true);
  });
  it("resolves week and last-week civil-date presets", () => {
    expect(resolveDashboardRange({ preset: "thisWeek" }, "2026-11-07")).toEqual(
      { from: "2026-11-02", to: "2026-11-08" }
    );
    expect(resolveDashboardRange({ preset: "lastWeek" }, "2026-11-07")).toEqual(
      { from: "2026-10-26", to: "2026-11-01" }
    );
  });
  it("resolves a leap-year month and year-end month", () => {
    expect(
      resolveDashboardRange({ preset: "thisMonth" }, "2024-02-29")
    ).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(
      resolveDashboardRange({ preset: "thisMonth" }, "2026-12-15")
    ).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("resolves thirty-day presets and custom dates", () => {
    expect(resolveDashboardRange({ preset: "last30" }, "2026-11-07")).toEqual({
      from: "2026-10-09",
      to: "2026-11-07",
    });
    expect(resolveDashboardRange({ preset: "next30" }, "2026-11-07")).toEqual({
      from: "2026-11-07",
      to: "2026-12-07",
    });
    expect(
      resolveDashboardRange(
        { preset: "custom", from: "2026-01-01", to: "2026-01-02" },
        "2026-11-07"
      )
    ).toEqual({ from: "2026-01-01", to: "2026-01-02" });
  });
  it("all dates ignores stale bounds", () =>
    expect(
      resolveDashboardRange({ preset: "all", from: "2026-01-01" }, "2026-11-07")
    ).toEqual({}));
  it("uses inclusive endpoints and excludes undated rows only for bounded ranges", () => {
    expect(
      inDashboardRange("2026-11-01", { from: "2026-11-01", to: "2026-11-07" })
    ).toBe(true);
    expect(
      inDashboardRange("2026-11-07", { from: "2026-11-01", to: "2026-11-07" })
    ).toBe(true);
    expect(inDashboardRange("2026-10-31", { from: "2026-11-01" })).toBe(false);
    expect(inDashboardRange(null, { from: "2026-11-01" })).toBe(false);
    expect(inDashboardRange(null, {})).toBe(true);
  });
});

describe("role-based dashboard sharing", () => {
  const board = { ownerId: 1, isShared: true, shareRoleIds: [10, 20] };
  it("owners and admins always see a dashboard", () => {
    expect(dashboardVisible({ ...board, isShared: false }, 1, false, [])).toBe(
      true
    );
    expect(dashboardVisible(board, 99, true, [])).toBe(true);
  });
  it("role sharing matches any explicitly assigned role at any scope", () => {
    expect(dashboardVisible(board, 2, false, [20])).toBe(true);
    expect(dashboardVisible(board, 2, false, [10, 99])).toBe(true);
    expect(dashboardVisible(board, 2, false, [99])).toBe(false);
    expect(dashboardVisible(board, 2, false, [])).toBe(false);
  });
  it("everyone sharing accepts empty or null roles", () => {
    expect(dashboardVisible({ ...board, shareRoleIds: [] }, 2, false, [])).toBe(
      true
    );
    expect(
      dashboardVisible({ ...board, shareRoleIds: null }, 2, false, [])
    ).toBe(true);
  });
  it("private overrides role matches", () =>
    expect(
      dashboardVisible({ ...board, isShared: false }, 2, false, [10])
    ).toBe(false));
});
