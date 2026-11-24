import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  dailyReportProgress,
  projects,
  tasks,
  users,
} from "../../../drizzle/schema";
import type { ReportConfig } from "../../../drizzle/schema";
import type { SecurityData } from "../../security/access";
import { WorkCalendar } from "../../engine/calendar";
import {
  buildExportCsv,
  buildExportSheet,
} from "../../../client/src/features/reports/exportSheet";

const mocks = vi.hoisted(() => ({
  values: vi.fn(),
  queries: [] as { table: unknown; predicate: unknown }[],
}));
vi.mock("../../db", () => ({
  db: async () => ({
    select: () => {
      let table: unknown, predicate: unknown;
      const chain: any = {};
      for (const key of ["leftJoin", "innerJoin", "limit", "orderBy"])
        chain[key] = () => chain;
      chain.from = (t: unknown) => {
        table = t;
        return chain;
      };
      chain.where = (p: unknown) => {
        predicate = p;
        return chain;
      };
      chain.then = (resolve: any, reject: any) => {
        mocks.queries.push({ table, predicate });
        const data =
          table === projects
            ? [{ id: 1, code: "J1", name: "Job", calendarId: 1 }]
            : table === users
              ? []
              : table === tasks
                ? [
                    {
                      id: 11,
                      projectId: 1,
                      name: "Sequence",
                      kind: "sequence",
                      isSummary: false,
                      startDate: "2026-11-02",
                      finishDate: "2026-11-06",
                      plannedTons: 50,
                      budgetCost: 1234567,
                      erectedTons: 999999,
                    },
                    {
                      id: 12,
                      projectId: 1,
                      name: "Sequence 2",
                      kind: "sequence",
                      isSummary: false,
                      startDate: "2026-11-02",
                      finishDate: "2026-11-06",
                      plannedTons: 25,
                      budgetCost: 1234567,
                      erectedTons: 999999,
                    },
                  ]
                : table === dailyReportProgress
                  ? [
                      {
                        p: { projectId: 1, reportDate: "2026-11-10", tons: 8 },
                        status: "approved",
                      },
                    ]
                  : [];
        return Promise.resolve(data).then(resolve, reject);
      };
      return chain;
    },
  }),
}));
vi.mock("../calendars", () => ({
  orgToday: async () => "2026-11-16",
  getCalendar: async () =>
    new WorkCalendar({ workDays: [1, 2, 3, 4, 5], hoursPerDay: 8 }),
}));
vi.mock("../customFields", () => ({
  getDefs: async () => [
    {
      key: "secret",
      label: "Financial rich text",
      fieldType: "richtext",
      isFinancial: true,
    },
    {
      key: "money",
      label: "Custom money",
      fieldType: "currency",
      isFinancial: true,
    },
    {
      key: "text_fin",
      label: "Financial text",
      fieldType: "text",
      isFinancial: true,
    },
  ],
  getValues: mocks.values,
}));
vi.mock("../wf", () => ({ itemLabel: () => "Item" }));
import { loadMaskedRows, runReport } from "../reports";

function security(financial = false, admin = false): SecurityData {
  return {
    userId: 7,
    isAdmin: admin,
    accessType: "full",
    roles: new Map([
      [
        1,
        {
          id: 1,
          key: "viewer",
          privileges: new Map([
            ["project.view", "grant"],
            ...(financial ? [["project.financials", "grant"] as const] : []),
          ]),
        },
      ],
    ]),
    assignments: [{ roleId: 1, scopeType: "global", scopeId: null }],
    projectWorkspace: new Map([[1, 1]]),
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    autoRoleIds: { pm: null, assignee: null },
  };
}
const config = (extra: Partial<ReportConfig> = {}): ReportConfig => ({
  source: "tasks",
  output: "table",
  columns: [
    "name",
    "plannedTons",
    "budgetCost",
    "cf_money",
    "cf_secret",
    "cf_unknown",
  ],
  filters: [],
  groupBy: "projectCode",
  seriesBy: "startDate",
  ...extra,
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.queries = [];
  mocks.values.mockResolvedValue(
    new Map(
      [11, 12].map(id => [
        id,
        {
          secret: "987654321",
          money: 7654321,
          text_fin: "7654321",
          unknown: 1111111,
        },
      ])
    )
  );
});

describe("real report service security boundary (no database connection)", () => {
  it.each(["kpi", "stacked", "pivot", "table"] as const)(
    "rejects financial rich-text and unknown metrics for %s, including export runs",
    async output => {
      for (const field of [
        "cf_secret",
        "cf_unknown",
        "__proto__",
        "constructor",
      ]) {
        await expect(
          runReport(
            security(),
            config({ output, subtotals: true, metric: { field, agg: "sum" } })
          )
        ).rejects.toThrow("Unknown or unavailable report field");
      }
      expect(mocks.values).not.toHaveBeenCalled();
    }
  );
  it.each(["groupBy", "seriesBy", "sort", "filters"] as const)(
    "rejects unknown %s before loading or inspecting values",
    async part => {
      const extra =
        part === "sort"
          ? { sort: [{ field: "cf_secret", dir: "asc" as const }] }
          : part === "filters"
            ? { filters: [{ field: "cf_secret", op: "gt", value: "1" }] }
            : { [part]: "cf_secret" };
      await expect(runReport(security(), config(extra))).rejects.toThrow(
        "Unknown or unavailable report field"
      );
      expect(mocks.values).not.toHaveBeenCalled();
    }
  );
  it.each(["sum", "avg", "min", "max"] as const)(
    "requires a numeric column for %s, even if financial text looks numeric",
    async agg => {
      await expect(
        runReport(
          security(true),
          config({ output: "kpi", metric: { field: "cf_text_fin", agg } })
        )
      ).rejects.toThrow("requires a numeric field");
      await expect(
        runReport(security(), config({ output: "kpi", metric: { agg } }))
      ).rejects.toThrow("requires a numeric field");
    }
  );
  it.each(["kpi", "stacked", "pivot", "table"] as const)(
    "masks real built-in and custom money before %s aggregation and CSV/xlsx inputs",
    async output => {
      for (const field of ["budgetCost", "cf_money"]) {
        const result = await runReport(
          security(),
          config({
            output,
            subtotals: true,
            limit: 1,
            metric: { field, agg: "sum" },
          })
        );
        expect(mocks.values).toHaveBeenCalled();
        if (output === "kpi") expect(result.kpi?.value).toBeNull();
        if (output === "table") {
          expect(result.summary?.value).toBeNull();
          expect(
            result.rows.every(r => r.budgetCost == null && r.cf_money == null)
          ).toBe(true);
          expect(
            result.groups?.every(
              g => !("budgetCost" in g.totals) && !("cf_money" in g.totals)
            )
          ).toBe(true);
        }
        if (output === "pivot")
          expect(result.rows.every(r => r.total == null && r.s0 == null)).toBe(
            true
          );
        if (output === "stacked")
          expect(
            result.stacked?.rows.every(r => r.total == null && r.s0 == null)
          ).toBe(true);
        for (const serialized of [
          JSON.stringify(result),
          buildExportCsv(result),
          JSON.stringify(buildExportSheet(result, "Masked")),
        ]) {
          for (const secret of ["987654321", "7654321", "1234567", "1111111"])
            expect(serialized).not.toContain(secret);
        }
      }
    }
  );
  it("strips financial rich text regardless of display eligibility or admin bypass", async () => {
    for (const s of [security(), security(true), security(false, true)]) {
      const rows = await loadMaskedRows(s, "tasks", undefined, "2026-11-07");
      expect(rows).toHaveLength(2);
      expect(rows.every(r => !("cf_secret" in r) && !("cf_unknown" in r))).toBe(
        true
      );
      expect(rows[0].cf_money).toBe(
        s.isAdmin || s.roles.get(1)?.privileges.has("project.financials")
          ? 7654321
          : null
      );
    }
  });
  it("retains authorized money and backward-compatible runReport arguments", async () => {
    expect(
      (
        await runReport(
          security(true),
          config({ output: "kpi", metric: { field: "cf_money", agg: "sum" } })
        )
      ).kpi?.value
    ).toBe(15308642);
    expect(
      (await runReport(security(), config(), { projectIds: [999] })).totalRows
    ).toBe(0);
  });
  it("loads weekly actuals by progress reportDate and restricts source SQL to visible jobs", async () => {
    const result = await runReport(security(), {
      source: "weeklyTons",
      output: "line",
      columns: [],
      filters: [],
      groupBy: "week",
      seriesBy: "measure",
      metric: { field: "tons", agg: "sum" },
    });
    expect(result.stacked?.rows).toEqual([
      { label: "2026-11-02", s0: 0, s1: 75, total: 75 },
      { label: "2026-11-09", s0: 8, s1: 0, total: 8 },
    ]);
    const dialect = new MySqlDialect();
    const query = dialect.sqlToQuery(
      mocks.queries.find(q => q.table === dailyReportProgress)!.predicate as any
    );
    expect(query.sql).toContain("projectId` in (?)");
    expect(query.params).toEqual([1, "approved"]);
    expect(result.columns.every(c => !c.financial)).toBe(true);
  });
});
