import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SecurityData } from "../security/access";
import { can } from "../security/access";

const mocks = vi.hoisted(() => ({
  security: null as unknown,
  visible: [1, 2],
  queue: [] as unknown[][],
  runReport: vi.fn(),
  tonsCurve: vi.fn(),
  getValues: vi.fn(),
}));
vi.mock("../db", () => ({
  db: async () => ({
    select: () => {
      const rows = mocks.queue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const key of [
        "from",
        "where",
        "innerJoin",
        "leftJoin",
        "orderBy",
        "groupBy",
        "limit",
      ])
        chain[key] = () => chain;
      chain.then = (
        resolve: (rows: unknown[]) => unknown,
        reject: (e: unknown) => unknown
      ) => Promise.resolve(rows).then(resolve, reject);
      return chain;
    },
  }),
}));
vi.mock("../bootstrap", () => ({
  getSetting: async () => ({ timezone: "America/Phoenix" }),
}));
vi.mock("./calendars", () => ({ orgToday: async () => "2026-11-07" }));
vi.mock("../routers/dashboard", () => ({ tonsCurve: mocks.tonsCurve }));
vi.mock("./reports", () => ({ runReport: mocks.runReport }));
vi.mock("./customFields", () => ({ getValues: mocks.getValues }));
vi.mock("../security/guard", async () => {
  const access = await import("../security/access");
  return {
    sec: async () => mocks.security,
    visibleProjects: async () => mocks.visible,
    hasJobModuleAccess: (s: SecurityData) =>
      s.isAdmin || ["full", "team_member"].includes(s.accessType),
    financialChecker: (s: SecurityData) => (pid: number) =>
      access.can(s, "project.financials", pid),
  };
});
import { dashboardWidgetEngine, type WidgetReport } from "./dashboardWidgets";

const ctx = { user: { id: 7, role: "user" }, req: {} } as Parameters<
  typeof dashboardWidgetEngine
>[0];
function security(
  accessType: SecurityData["accessType"] = "team_member",
  financial = false
): SecurityData {
  return {
    userId: 7,
    isAdmin: false,
    accessType,
    roles: new Map([
      [
        10,
        {
          id: 10,
          key: "viewer",
          privileges: new Map([
            ["project.view", "grant"],
            ["log.view", "grant"],
            ...(financial ? [["project.financials", "grant"] as const] : []),
          ]),
        },
      ],
    ]),
    assignments: [{ roleId: 10, scopeType: "global", scopeId: null }],
    projectWorkspace: new Map([
      [1, 10],
      [2, 20],
    ]),
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    autoRoleIds: { pm: null, assignee: null },
  };
}
const report: WidgetReport = {
  id: 4,
  name: "Shared metric",
  config: {
    source: "tasks",
    columns: ["name"],
    filters: [],
    output: "table",
    metric: { field: "plannedTons", agg: "avg" },
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.security = security();
  mocks.visible = [1, 2];
  mocks.queue = [
    [
      { id: 1, code: "J1", name: "Visible one" },
      { id: 2, code: "J2", name: "Visible two" },
    ],
  ];
  mocks.tonsCurve.mockResolvedValue([]);
  mocks.getValues.mockResolvedValue(new Map());
  mocks.runReport.mockResolvedValue({
    output: "kpi",
    columns: [],
    rows: [],
    totalRows: 2,
    truncated: false,
    kpi: { value: 12.5 },
    metricColumn: { key: "plannedTons", label: "Planned", type: "number" },
  });
});

describe("dashboard widget viewer-scoped execution", () => {
  it("intersects job and workspace inputs before invoking portfolio computations", async () => {
    const engine = await dashboardWidgetEngine(ctx, {
      projectIds: [1, 2, 999],
      workspaceId: 10,
    });
    await engine.render(
      { type: "builtin", size: "full", config: { key: "tons" } },
      null
    );
    expect(engine.params.projectIds).toEqual([1]);
    expect(mocks.tonsCurve).toHaveBeenCalledWith([1], "2026-11-07", {
      from: undefined,
      to: undefined,
    });
  });
  it("passes inclusive dashboard date parameters into reports", async () => {
    const engine = await dashboardWidgetEngine(ctx, {
      projectIds: [2, 999],
      range: { preset: "thisWeek" },
    });
    await engine.render({ reportId: 4, size: "md" }, report);
    expect(mocks.runReport).toHaveBeenCalledWith(
      mocks.security,
      expect.objectContaining({ limit: 50 }),
      { projectIds: [2], from: "2026-11-02", to: "2026-11-08" }
    );
  });
  it("preserves an explicit empty project filter", async () => {
    const engine = await dashboardWidgetEngine(ctx, { projectIds: [] });
    await engine.render({ reportId: 4, size: "md" }, report);
    expect(mocks.runReport.mock.calls[0][2].projectIds).toEqual([]);
  });
  it("legacy widgets still run as saved reports", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      { reportId: 4, title: "Legacy", size: "lg" },
      report
    );
    expect(w.report?.id).toBe(4);
    expect(w.result).not.toBeNull();
    expect(w.error).toBeNull();
  });
  it("unavailable report references never expose metadata or invoke the engine", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render({ reportId: 999, size: "md" }, null);
    expect(w).toMatchObject({
      report: null,
      result: null,
      data: null,
      error: "Report unavailable",
    });
    expect(mocks.runReport).not.toHaveBeenCalled();
  });
  it("unavailable KPI report references also fail closed", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      { type: "kpi", size: "sm", config: { reportId: 999 } },
      null
    );
    expect(w.error).toBe("Report unavailable");
    expect(w.report).toBeNull();
    expect(w.data).toBeNull();
    expect(mocks.runReport).not.toHaveBeenCalled();
  });
  it.each(["changeOrders", "backcharges"])(
    "%s hides financial content without permission",
    async key => {
      const engine = await dashboardWidgetEngine(ctx);
      const w = await engine.render(
        { type: "builtin", size: "md", config: { key } },
        null
      );
      expect(w.error).toBe("Requires financial access");
      expect(w.data).toBeNull();
      expect(mocks.getValues).not.toHaveBeenCalled();
    }
  );
  it.each(["pendingCo", "outstandingBackcharges"])(
    "%s KPI requires financial access",
    async measure => {
      const engine = await dashboardWidgetEngine(ctx);
      const w = await engine.render(
        { type: "kpi", size: "sm", config: { measure } },
        null
      );
      expect(w.error).toBe("Requires financial access");
      expect(w.data).toBeNull();
    }
  );
  it("log-only viewers cannot use tons and crew widgets", async () => {
    mocks.security = security("app_only");
    const engine = await dashboardWidgetEngine(ctx);
    expect(
      (
        await engine.render(
          { type: "builtin", size: "md", config: { key: "tons" } },
          null
        )
      ).error
    ).toBe("Requires job-module access");
    expect(
      (
        await engine.render(
          { type: "kpi", size: "sm", config: { measure: "crewHours" } },
          null
        )
      ).error
    ).toBe("Requires job-module access");
    expect(mocks.tonsCurve).not.toHaveBeenCalled();
  });
  it("log-only viewers may see permitted RFI counts", async () => {
    mocks.security = security("app_only");
    mocks.queue.push([]);
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      {
        type: "kpi",
        size: "sm",
        config: { measure: "openRfis", target: 0, higherIsBetter: false },
      },
      null
    );
    expect(w.error).toBeNull();
    expect(w.data).toMatchObject({ value: 0, status: "green" });
  });
  it("report KPI uses a single engine aggregate, not a sum of group averages", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      {
        type: "kpi",
        size: "sm",
        config: { reportId: 4, target: 10, higherIsBetter: true, amberPct: 5 },
      },
      report
    );
    expect(w.data).toMatchObject({ kind: "kpi", value: 12.5, status: "green" });
    expect(mocks.runReport.mock.calls[0][1]).toMatchObject({
      output: "kpi",
      groupBy: undefined,
    });
  });
  it("detects a financial KPI metric even if it is not in report display columns", async () => {
    mocks.runReport.mockResolvedValue({
      columns: [],
      rows: [],
      totalRows: 1,
      kpi: { value: null },
      metricColumn: { key: "budget", type: "currency", financial: true },
    });
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      { type: "kpi", size: "sm", config: { reportId: 4 } },
      report
    );
    expect(w.error).toBe("Requires financial access");
    expect(w.data).toBeNull();
  });
  it("does not coerce unavailable metrics into zero or a positive status", async () => {
    mocks.security = security("full", true);
    expect(can(mocks.security as SecurityData, "project.financials", 1)).toBe(
      true
    );
    mocks.runReport.mockResolvedValue({
      columns: [],
      rows: [],
      totalRows: 0,
      kpi: { value: null },
      metricColumn: { key: "budget", type: "currency", financial: true },
    });
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      { type: "kpi", size: "sm", config: { reportId: 4, target: 1 } },
      report
    );
    expect(w.error).toBeNull();
    expect(w.data).toMatchObject({
      value: null,
      status: "neutral",
      unit: "money",
    });
  });
  it("unfiltered global bid metrics are not accidentally restricted to job rows", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    await engine.render(
      { reportId: 4, size: "md" },
      { ...report, config: { ...report.config, source: "bids" } }
    );
    expect(mocks.runReport.mock.calls[0][2]).toEqual({
      from: undefined,
      to: undefined,
    });
  });
  it("explicit job filters still apply to global bids", async () => {
    const engine = await dashboardWidgetEngine(ctx, { projectIds: [] });
    await engine.render(
      { reportId: 4, size: "md" },
      { ...report, config: { ...report.config, source: "bids" } }
    );
    expect(mocks.runReport.mock.calls[0][2].projectIds).toEqual([]);
  });
  it("notes remain text and do not invoke any data source", async () => {
    const engine = await dashboardWidgetEngine(ctx);
    const w = await engine.render(
      {
        type: "note",
        size: "full",
        config: { text: "<b>Not HTML</b>\nNext line" },
      },
      null
    );
    expect(w.config?.text).toBe("<b>Not HTML</b>\nNext line");
    expect(w.data).toBeNull();
    expect(mocks.runReport).not.toHaveBeenCalled();
  });
});
