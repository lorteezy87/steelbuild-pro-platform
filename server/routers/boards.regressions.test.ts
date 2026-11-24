import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import type { TrpcContext } from "../_core/context";
import type { SecurityData } from "../security/access";
import {
  captureCompanyTemplate,
  readCompanyTemplate,
  templateReportIds,
} from "../../shared/dashboardTemplates";
import { dashboardWidgetsSchema } from "../../shared/dashboardWidgets";

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  reads: [] as unknown[][],
  writes: [] as {
    table: string;
    values: Record<string, any>;
    transaction: boolean;
  }[],
  attempts: [] as { table: string; transaction: boolean }[],
  selected: [] as string[],
  nextId: 100,
  failDashboard: false,
  transactions: 0,
}));
vi.mock("../db", () => ({ db: mocks.db }));
vi.mock("../bootstrap", () => ({ ensureBootstrap: async () => {} }));
vi.mock("../services/dashboardWidgets", () => ({
  dashboardWidgetEngine: async () => ({
    render: async (w: unknown) => w,
    filters: {},
    params: {},
    today: "2026-11-07",
    jobs: [],
    financialProjectCount: 0,
  }),
}));
import { boardsRouter } from "./boards";

// Every select and insert is an in-memory fixture. No connection / bootstrap or
// production mutation is possible, including tests of transaction rollback.
function connection(transaction = false): any {
  return {
    select() {
      const rows = mocks.reads.shift();
      if (!rows) throw new Error("Unexpected fixture SELECT");
      const chain: any = {
        from(table: any) {
          mocks.selected.push(getTableName(table));
          return chain;
        },
        where() {
          return chain;
        },
        leftJoin() {
          return chain;
        },
        limit() {
          return chain;
        },
        orderBy() {
          return chain;
        },
        then(resolve: any, reject: any) {
          return Promise.resolve(structuredClone(rows)).then(resolve, reject);
        },
      };
      return chain;
    },
    insert(table: any) {
      const name = getTableName(table);
      return {
        values(values: Record<string, any>) {
          return {
            async $returningId() {
              mocks.attempts.push({ table: name, transaction });
              if (name === "dashboards" && mocks.failDashboard)
                throw new Error("Fixture dashboard insert failed");
              const id = ++mocks.nextId;
              mocks.writes.push({
                table: name,
                values: structuredClone({ id, ...values }),
                transaction,
              });
              return [{ id }];
            },
          };
        },
      };
    },
    async transaction(callback: (tx: any) => Promise<unknown>) {
      mocks.transactions++;
      const start = mocks.writes.length;
      try {
        return await callback(connection(true));
      } catch (e) {
        mocks.writes.splice(start);
        throw e;
      }
    },
  };
}
function security(
  author = true,
  overrides: Partial<SecurityData> = {}
): SecurityData {
  return {
    userId: 7,
    isAdmin: false,
    accessType: "full",
    roles: new Map([
      [
        10,
        {
          id: 10,
          key: "author",
          privileges: new Map(author ? [["report.create", "grant"]] : []),
        },
      ],
      [
        20,
        {
          id: 20,
          key: "configured_pm",
          privileges: new Map([["project.view", "grant"]]),
        },
      ],
      [
        30,
        {
          id: 30,
          key: "configured_assignee",
          privileges: new Map([["project.view", "grant"]]),
        },
      ],
    ]),
    assignments: [{ roleId: 10, scopeType: "global", scopeId: null }],
    projectWorkspace: new Map([[1, 100]]),
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    autoRoleIds: { pm: 20, assignee: 30 },
    ...overrides,
  };
}
function caller(s = security()) {
  return boardsRouter.createCaller({
    req: { headers: {} },
    res: {},
    quiet: true,
    sec: Promise.resolve(s),
    user: {
      id: s.userId,
      role: s.isAdmin ? "admin" : "user",
      isActive: true,
      accessType: s.accessType,
    },
  } as unknown as TrpcContext);
}
const widgets = dashboardWidgetsSchema.parse([
  { id: "legacy", reportId: 11, size: "md" },
  { id: "report", type: "report", reportId: 12, size: "full" },
  {
    id: "kpi",
    type: "kpi",
    size: "sm",
    config: { reportId: 11, target: 50, higherIsBetter: false, amberPct: 4 },
  },
  { id: "builtin", type: "builtin", size: "lg", config: { key: "tons" } },
  { id: "measure", type: "kpi", size: "sm", config: { measure: "openRfis" } },
  {
    id: "note",
    type: "note",
    size: "full",
    config: { text: "Keep these notes" },
  },
]);
const sourceReports = [11, 12].map(id => ({
  id,
  ownerId: 88,
  isShared: false,
  name: `Admin private report ${id}`,
  description: `Definition ${id}`,
  config: {
    source: "tasks",
    columns: ["name"],
    filters: [],
    output: "table" as const,
  },
}));
const payload = () =>
  captureCompanyTemplate(widgets, sourceReports, { userId: 1, isAdmin: true });
const company = (stored: unknown = payload()) => ({
  id: 3,
  name: "Company operations",
  description: "Company view",
  category: "Company",
  widgets: stored,
  filters: { projectIds: [1] },
  createdBy: 1,
});
const board = (overrides = {}) => ({
  id: 8,
  ownerId: 88,
  name: "Shared",
  isShared: true,
  shareRoleIds: [20],
  widgets: [],
  filters: {},
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reads = [];
  mocks.writes = [];
  mocks.attempts = [];
  mocks.selected = [];
  mocks.nextId = 100;
  mocks.failDashboard = false;
  mocks.transactions = 0;
  mocks.db.mockImplementation(async () => connection());
});

describe("dashboard router sharing regressions (mocked DB)", () => {
  it.each(["pm", "assignee"] as const)(
    "list and get recognize automatic %s membership",
    async role => {
      const s = security(false, {
        [role === "pm" ? "pmProjectIds" : "assigneeProjectIds"]: new Set([1]),
      });
      const b = board({ shareRoleIds: [role === "pm" ? 20 : 30] });
      mocks.reads = [[{ b, ownerName: "Admin" }], [b]];
      expect((await caller(s).list()).map(b => b.id)).toEqual([8]);
      expect((await caller(s).get({ id: 8 })).id).toBe(8);
    }
  );
  it("list hides role mismatches and get rejects them", async () => {
    mocks.reads = [[{ b: board(), ownerName: "Admin" }], [board()]];
    expect(await caller(security(false)).list()).toEqual([]);
    await expect(caller(security(false)).get({ id: 8 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
  it.each(["owner", "admin"])(
    "keeps the %s bypass for private dashboards",
    async who => {
      const s = security(false, { isAdmin: who === "admin" });
      const b = board({ ownerId: who === "owner" ? 7 : 88, isShared: false });
      mocks.reads = [[{ b, ownerName: "Owner" }], [b]];
      expect(await caller(s).list()).toHaveLength(1);
      expect((await caller(s).get({ id: 8 })).id).toBe(8);
    }
  );
});

describe("dashboard company-template regressions (mocked DB)", () => {
  it("admin save captures regular and KPI report definitions into the existing JSON column", async () => {
    mocks.reads = [[board({ widgets })], sourceReports];
    await caller(security(false, { isAdmin: true })).saveCompanyTemplate({
      id: 8,
      name: "Captured",
    });
    const saved = mocks.writes[0];
    expect(saved.table).toBe("dashboard_templates");
    expect(
      readCompanyTemplate(saved.values.widgets).reports.map(r => r.sourceId)
    ).toEqual([11, 12]);
    expect(mocks.selected).toEqual(["dashboards", "reports"]);
  });
  it("gallery returns only safe widget previews and counts, never admin report definitions", async () => {
    mocks.reads = [[company()]];
    const gallery = await caller(security(false)).templates();
    expect(gallery.company[0].reportCount).toBe(2);
    expect(gallery.company[0].reportWidgetCount).toBe(3);
    expect(templateReportIds(gallery.company[0].widgets)).toEqual([]);
    expect(JSON.stringify(gallery.company)).not.toContain(
      "Admin private report"
    );
    expect(JSON.stringify(gallery.company)).not.toContain("Definition 11");
    expect(JSON.stringify(gallery.company)).not.toContain('"source":"tasks"');
  });
  it("creates two private owned reports and the remapped dashboard in one transaction", async () => {
    mocks.reads = [[company()]];
    const result = await caller().createFromTemplate({ companyId: 3 });
    expect(result.reportCount).toBe(2);
    expect(mocks.transactions).toBe(1);
    expect(mocks.writes.map(w => w.table)).toEqual([
      "reports",
      "reports",
      "dashboards",
    ]);
    expect(mocks.writes.every(w => w.transaction)).toBe(true);
    const [first, second, dashboard] = mocks.writes.map(w => w.values);
    expect(first).toMatchObject({
      ownerId: 7,
      isShared: false,
      name: sourceReports[0].name,
      description: sourceReports[0].description,
      config: sourceReports[0].config,
    });
    expect(second).toMatchObject({ ownerId: 7, isShared: false });
    expect(dashboard).toMatchObject({
      ownerId: 7,
      isShared: false,
      shareRoleIds: null,
      templateKey: "company:3",
    });
    expect(dashboard.widgets[0].reportId).toBe(first.id);
    expect(dashboard.widgets[1].reportId).toBe(second.id);
    expect(dashboard.widgets[2]).toMatchObject({
      config: {
        reportId: first.id,
        target: 50,
        higherIsBetter: false,
        amberPct: 4,
      },
    });
    expect(templateReportIds(dashboard.widgets)).toEqual([101, 102]);
    // Only the template is read: original admin report IDs are never resolved.
    expect(mocks.selected).toEqual(["dashboard_templates"]);
  });
  it("creates no saved reports without report.create and retains safe widgets with explanatory notes", async () => {
    mocks.reads = [[company()]];
    const result = await caller(security(false)).createFromTemplate({
      companyId: 3,
    });
    expect(result.reportCount).toBe(0);
    expect(result.message).toContain("Report creation access is required");
    expect(mocks.writes).toHaveLength(1);
    const copy = mocks.writes[0].values.widgets;
    expect(templateReportIds(copy)).toEqual([]);
    expect(copy.slice(3)).toEqual(widgets.slice(3));
    expect(copy.slice(0, 3).every((w: any) => w.type === "note")).toBe(true);
    expect(JSON.stringify(copy)).not.toContain("Admin private report");
    expect(mocks.selected).toEqual(["dashboard_templates"]);
  });
  it("reads older company templates safely without reopening or exposing source reports", async () => {
    mocks.reads = [[company(widgets)]];
    const result = await caller().createFromTemplate({ companyId: 3 });
    expect(result.reportCount).toBe(0);
    expect(result.message).toContain("older or incomplete");
    expect(mocks.writes.map(w => w.table)).toEqual(["dashboards"]);
    expect(templateReportIds(mocks.writes[0].values.widgets)).toEqual([]);
    expect(mocks.selected).toEqual(["dashboard_templates"]);
  });
  it("rolls back report copies if dashboard creation fails", async () => {
    mocks.reads = [[company()]];
    mocks.failDashboard = true;
    await expect(caller().createFromTemplate({ companyId: 3 })).rejects.toThrow(
      "Fixture dashboard insert failed"
    );
    expect(mocks.writes).toEqual([]);
    expect(mocks.attempts.map(w => w.table)).toEqual([
      "reports",
      "reports",
      "dashboards",
    ]);
    expect(mocks.attempts.every(w => w.transaction)).toBe(true);
  });
  it("reuses saved-report config validation before writing anything", async () => {
    const invalid = payload();
    invalid.reports[0].config = {
      ...invalid.reports[0].config,
      output: "invalid" as "table",
    };
    mocks.reads = [[company(invalid)]];
    await expect(
      caller().createFromTemplate({ companyId: 3 })
    ).rejects.toThrow();
    expect(mocks.writes).toEqual([]);
    expect(mocks.transactions).toBe(0);
  });
  it("still creates built-in template reports privately in the dashboard transaction", async () => {
    const result = await caller().createFromTemplate({
      key: "estimating-bids",
    });
    expect(result.reportCount).toBe(2);
    expect(mocks.writes.map(w => w.table)).toEqual([
      "reports",
      "reports",
      "dashboards",
    ]);
    expect(
      mocks.writes.every(
        w =>
          w.transaction && w.values.ownerId === 7 && w.values.isShared === false
      )
    ).toBe(true);
    const copy = mocks.writes[2].values.widgets;
    expect(copy[0].reportId).toBe(101);
    expect(copy[1].config.reportId).toBe(102);
  });
  it("retains built-in template fallbacks without report creation access", async () => {
    const result = await caller(security(false)).createFromTemplate({
      key: "estimating-bids",
    });
    expect(result.reportCount).toBe(0);
    expect(mocks.writes.map(w => w.table)).toEqual(["dashboards"]);
    expect(templateReportIds(mocks.writes[0].values.widgets)).toEqual([]);
  });
  it("allows administrator report copies without an explicit report.create assignment", async () => {
    mocks.reads = [[company()]];
    const result = await caller(
      security(false, { isAdmin: true, assignments: [] })
    ).createFromTemplate({ companyId: 3 });
    expect(result.reportCount).toBe(2);
  });
});
