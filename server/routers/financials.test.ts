import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { dailyReportProgress } from "../../drizzle/schema";

const mocks = vi.hoisted(() => ({
  queries: [] as { table: unknown; predicate: unknown }[],
  progress: [{ tons: 8, pieces: 4 }],
  project: {
    id: 1,
    contractValue: 1000,
    percentComplete: 90,
    totalTons: 500,
    projectedCost: null as number | null,
    budget: 800,
    contractType: "lump_sum",
    retainagePct: 10,
    plannedValue: 700,
    earnedValue: 600,
    actualCost: 400,
  },
  guard: vi.fn(),
}));
vi.mock("../_core/trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.create();
  return { router: t.router, protectedProcedure: t.procedure };
});
vi.mock("../security/guard", () => ({ requireJobModule: mocks.guard }));
vi.mock("./_util", async () => {
  const { z } = await import("zod");
  return {
    zId: z.number(),
    round2: (n: number) => Math.round(n * 100) / 100,
    getProjectOr404: async () => mocks.project,
  };
});
vi.mock("../services/customFields", () => ({
  getValues: async () => new Map(),
}));
vi.mock("../services/equipmentRental", () => ({
  projectRentals: async () => ({
    costToDate: 0,
    termCost: 0,
    lines: [],
    unpriced: [],
    unbookedUsage: [],
  }),
}));
vi.mock("../services/calendars", () => ({
  orgToday: async () => "2026-11-10",
}));
vi.mock("../services/recompute", () => ({
  projectCosts: async () => ({
    total: 400,
    laborHours: 40,
    laborBill: 0,
    expenseBill: 0,
  }),
}));
vi.mock("../db", () => ({
  db: async () => ({
    select: () => {
      let table: unknown, predicate: unknown;
      const chain: any = {};
      for (const key of ["innerJoin", "leftJoin", "groupBy"])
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
        return Promise.resolve(
          table === dailyReportProgress ? mocks.progress : []
        ).then(resolve, reject);
      };
      return chain;
    },
  }),
}));
import { financialsRouter } from "./financials";

beforeEach(() => {
  mocks.queries = [];
  mocks.progress = [{ tons: 8, pieces: 4 }];
  mocks.project.projectedCost = null;
  mocks.project.budget = 800;
  mocks.guard.mockReset();
});
describe("financial summary production boundary", () => {
  it("forecasts from budget, never below it, and shows the straight line only as reference", async () => {
    const result = await financialsRouter
      .createCaller({})
      .summary({ projectId: 1 });
    expect(result.projectedCost).toBe(800);
    expect(result.forecastBasis).toBe("budget");
    expect(result.straightLineCost).toBeCloseTo(444.44, 2);
  });
  it("uses approved posted quantities from the same job and propagates missing forecast", async () => {
    mocks.project.budget = 0;
    const result = await financialsRouter
      .createCaller({})
      .summary({ projectId: 1 });
    expect(mocks.guard).toHaveBeenCalledWith({}, 1, "project.financials");
    expect(result.actualErectedTons).toBe(8);
    expect(result.costPerTon).toBe(50);
    expect(result.laborHoursPerTon).toBe(5);
    expect(result.projectedCost).toBeNull();
    expect(result.projectedMargin).toBeNull();
    expect(result.remainingCost).toBeNull();
    expect(result.commitments).toBeNull();
    const query = new MySqlDialect().sqlToQuery(
      mocks.queries.find(q => q.table === dailyReportProgress)!.predicate as any
    );
    expect(query.sql).toContain("`daily_report_progress`.`posted` = ?");
    expect(query.sql).toContain("`daily_reports`.`status` = ?");
    expect(query.sql).toContain("`daily_report_progress`.`projectId` = ?");
    expect(query.sql).toContain("`daily_reports`.`projectId` = ?");
    expect(query.params).toEqual([1, 1, "approved", true]);
  });
  it("withholds productivity metrics when some posted pieces lack weights", async () => {
    mocks.progress.push({ tons: 0, pieces: 3 });
    const result = await financialsRouter
      .createCaller({})
      .summary({ projectId: 1 });
    expect(result.production.knownTons).toBe(8);
    expect(result.actualErectedTons).toBeNull();
    expect(result.costPerTon).toBeNull();
  });
});
