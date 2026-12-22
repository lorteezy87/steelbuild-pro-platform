import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";
import type { SecurityData } from "../security/access";

const state = vi.hoisted(() => ({
  d: null as any,
  jobs: new Map<number, number[]>(),
}));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../security/guard")>()),
  requirePriv: async () => {},
  sec: async (ctx: any): Promise<SecurityData> => ({
    userId: ctx.user.id,
    isAdmin: ctx.user.role === "admin",
    accessType: "full",
    roles: new Map([
      [
        50,
        {
          id: 50,
          key: "pm",
          privileges: new Map([
            ["project.view", "grant"],
            ["project.financials", "grant"],
            ["expense.approve", "grant"],
          ]),
        },
      ],
    ]),
    assignments: [],
    pmProjectIds: new Set(state.jobs.get(ctx.user.id) ?? []),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([
      [1, 1],
      [2, 1],
    ]),
    autoRoleIds: { pm: 50, assignee: null },
  }),
}));
vi.mock("../services/calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/calendars")>()),
  orgToday: async () => "2026-12-14",
}));
const notify = vi.hoisted(() => vi.fn(async (..._a: any[]) => {}));
vi.mock("../services/events", () => ({
  emit: async () => {},
  logActivity: async () => {},
  notify,
  notifyUsers: async () => [],
}));
vi.mock("../services/recompute", () => ({ recomputeProject: async () => {} }));
import { expenseReportsRouter } from "./expenseReports";
import { expensesRouter } from "./expenses";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("expense reports against real MySQL", () => {
  const name = `keystone_exprep_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const as = (id: number, role = "user") => {
    const ctx = {
      user: { id, name: `U${id}`, isActive: true, accessType: "full", role },
    } as any;
    return {
      reports: expenseReportsRouter.createCaller(ctx),
      expenses: expensesRouter.createCaller(ctx),
    };
  };
  const hand = as(11), // the person claiming
    pmOne = as(7), // PM of job 1 only
    books = as(9); // both jobs
  const period = { periodStart: "2026-12-07", periodEnd: "2026-12-13" };
  const spend = (over: Record<string, unknown> = {}) =>
    hand.expenses.save({
      projectId: 1,
      expenseCodeId: 1,
      expenseDate: "2026-12-08",
      vendor: "Shell",
      description: "Lift fuel",
      amount: 40,
      ...over,
    } as any);
  async function decide(
    who: ReturnType<typeof as>,
    action: "approve" | "reject",
    only?: number[]
  ) {
    const rows = (await who.expenses.approvals()).filter(
      r => !only || only.includes(r.e.id)
    );
    return who.expenses.decide({
      ids: rows.map(r => r.e.id),
      action,
      reason: action === "reject" ? "Wrong job" : undefined,
      seen: rows.map(r => ({ id: r.e.id, stamp: r.stamp })),
    });
  }

  beforeAll(async () => {
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
    state.d = drizzle(pool);
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort()) {
      // Codes a company already has when the reports migration arrives.
      if (file.startsWith("0054"))
        await pool.query(
          "INSERT INTO expense_codes(id,name) VALUES(1,'Fuel'),(2,'Mileage'),(3,'Per Diem')"
        );
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    }
    for (const id of [7, 9, 11, 12])
      await pool.query("INSERT INTO users(id,openId,name) VALUES(?,?,?)", [
        id,
        `u${id}`,
        `U${id}`,
      ]);
    await pool.query("INSERT INTO workspaces(id,name) VALUES(1,'Main')");
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,managerId) VALUES(1,1,'26-006','CAMI',7),(2,1,'25-014','Madison',9)"
    );
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    state.jobs = new Map([
      [7, [1]],
      [9, [1, 2]],
    ]);
    notify.mockClear();
    await pool.query("DELETE FROM expenses");
    await pool.query("DELETE FROM expense_reports");
    await pool.query("UPDATE expense_codes SET rate=0.76 WHERE id=2");
  });

  it("figures miles and days from the rate, and keeps a line at the rate it was entered", async () => {
    const miles = await spend({
      expenseCodeId: 2,
      amount: undefined,
      quantity: 148,
      unitRate: 5, // ignored: the code has a rate
    });
    await expect(
      spend({ expenseCodeId: 3, amount: undefined, quantity: 4 })
    ).rejects.toThrow(/rate per day/);
    await spend({
      expenseCodeId: 3,
      amount: undefined,
      quantity: 4,
      unitRate: 75,
    });
    const rows = await hand.expenses.mine();
    expect(rows.map(r => [r.e.unit, r.e.unitRate, r.e.amount]).sort()).toEqual([
      ["day", 75, 300],
      ["mile", 0.76, 112.48],
    ]);
    await pool.query("UPDATE expense_codes SET rate=0.8 WHERE id=2");
    await spend({
      id: miles.id,
      expenseCodeId: 2,
      amount: undefined,
      quantity: 100,
    });
    expect(
      (await hand.expenses.mine()).find(r => r.e.id === miles.id)!.e.amount
    ).toBe(76);
    await expect(spend({ amount: undefined })).rejects.toThrow(/amount/);
  });

  it("goes from draft through a correction to reimbursed", async () => {
    const a = await spend();
    const b = await spend({ projectId: 2, amount: 412.36, vendor: "Airgas" });
    const { id } = await hand.reports.save({
      title: "CAMI week",
      ...period,
      advance: 50,
      expenseIds: [a.id, b.id],
    });
    const c = await spend({
      reportId: id,
      amount: 90,
      vendor: "Hilti",
      paidWith: "company",
    });
    let r = await hand.reports.get({ id });
    expect(r).toMatchObject({
      state: "draft",
      hidden: 0,
      totals: {
        total: 542.36,
        company: 90,
        personal: 452.36,
        advance: 50,
        due: 402.36,
      },
      can: { edit: true, remove: true, pay: false },
    });
    expect(r.checks.map(x => [x.lineId, x.kind])).toEqual([
      [b.id, "receipt"],
      [c.id, "receipt"],
    ]);
    // Nobody else reads a draft, and its lines are sent in together.
    await expect(pmOne.reports.get({ id })).rejects.toThrow(/not found/);
    await expect(hand.expenses.submit({ ids: [a.id] })).rejects.toThrow(
      /Submit the report/
    );

    await hand.reports.submit({ id });
    expect(notify.mock.calls[0][1].sort()).toEqual([7, 9]);
    await expect(spend({ reportId: id })).rejects.toThrow(/can no longer/);
    await expect(
      hand.reports.removeExpense({ id, expenseId: a.id })
    ).rejects.toThrow(/can no longer/);
    await expect(hand.reports.remove({ id })).rejects.toThrow(/can no longer/);
    await expect(
      books.reports.markPaid({ id, paidOn: "2026-12-18", method: "ach" })
    ).rejects.toThrow(/Only an approved/);

    // A PM sees and decides only their job's part.
    const part = await pmOne.reports.get({ id });
    expect(part.lines.map(l => l.id).sort()).toEqual([a.id, c.id]);
    expect(part).toMatchObject({
      hidden: 1,
      advance: 0,
      totals: { total: 130 },
      can: { edit: false, pay: false },
    });
    expect(part.lines.every(l => l.canDecide)).toBe(true);
    expect((await hand.reports.get({ id })).lines.some(l => l.canDecide)).toBe(
      false
    );
    await decide(pmOne, "reject", [a.id]);
    await decide(pmOne, "approve", [c.id]);
    expect((await hand.reports.get({ id })).state).toBe("returned");
    await expect(
      hand.reports.removeExpense({ id, expenseId: c.id })
    ).rejects.toThrow(/stays on the report/);

    await spend({ id: a.id, projectId: 2 });
    expect((await hand.reports.get({ id })).state).toBe("returned");
    await hand.reports.submit({ id });
    expect((await hand.reports.get({ id })).state).toBe("submitted");
    await decide(books, "approve");
    r = await hand.reports.get({ id });
    expect(r).toMatchObject({ state: "approved", can: { pay: false } });
    expect(r.lines.every(l => l.approvedByName)).toBe(true);

    expect(await pmOne.reports.toPay({ paid: false })).toEqual([]);
    expect(await books.reports.toPay({ paid: false })).toMatchObject([
      { id, ownerName: "U11", totals: { due: 402.36 } },
    ]);
    await expect(
      pmOne.reports.markPaid({ id, paidOn: "2026-12-18", method: "check" })
    ).rejects.toThrow(/not found/);
    await books.reports.markPaid({
      id,
      paidOn: "2026-12-18",
      method: "check",
      ref: "10442",
    });
    expect(await hand.reports.get({ id })).toMatchObject({
      state: "paid",
      paidByName: "U9",
      paidRef: "10442",
    });
    await expect(
      books.reports.markPaid({ id, paidOn: "2026-12-18", method: "check" })
    ).rejects.toThrow(/Only an approved/);
    expect(await books.reports.toPay({ paid: false })).toEqual([]);
    expect(await books.reports.toPay({ paid: true })).toHaveLength(1);
    await books.reports.undoPaid({ id });
    expect((await hand.reports.get({ id })).state).toBe("approved");
  });

  it("keeps people out of each other's reports, and an expense on one report only", async () => {
    const a = await spend();
    const one = await hand.reports.save({
      title: "One",
      ...period,
      expenseIds: [a.id],
    });
    await expect(
      hand.reports.save({ title: "Two", ...period, expenseIds: [a.id] })
    ).rejects.toThrow(/already on ER-/);
    expect(await hand.reports.mine()).toHaveLength(1); // the failed one left nothing behind
    const other = as(12);
    await expect(
      other.reports.save({ title: "Mine", ...period, expenseIds: [a.id] })
    ).rejects.toThrow(/your own/);
    for (const attempt of [
      () => other.reports.get({ id: one.id }),
      () => other.reports.submit({ id: one.id }),
      () => other.reports.remove({ id: one.id }),
      () => other.reports.save({ id: one.id, title: "X", ...period }),
    ])
      await expect(attempt()).rejects.toThrow(/not found/);
    await expect(
      hand.reports.save({
        title: "Backwards",
        periodStart: "2026-12-13",
        periodEnd: "2026-12-07",
      })
    ).rejects.toThrow(/before its start/);

    await hand.reports.remove({ id: one.id });
    expect((await hand.expenses.mine())[0].e).toMatchObject({
      id: a.id,
      reportId: null,
      state: "saved",
    });
  });

  it("gathers expenses approved one at a time, and warns when one is claimed twice", async () => {
    const a = await spend();
    await hand.expenses.submit({ ids: [a.id] });
    await decide(pmOne, "approve");
    await spend(); // the same fuel again, off the report
    const { id } = await hand.reports.save({
      title: "Late paperwork",
      ...period,
      expenseIds: [a.id],
    });
    const draft = await hand.reports.get({ id });
    expect(draft.state).toBe("draft");
    expect(draft.checks.map(c => c.kind)).toEqual(["duplicate"]);
    await hand.reports.submit({ id });
    expect((await hand.reports.get({ id })).state).toBe("approved");
  });

  it("stops people reimbursing themselves unless they are an administrator", async () => {
    const mine = await books.expenses.save({
      projectId: 1,
      expenseCodeId: 1,
      expenseDate: "2026-12-08",
      description: "Bolts",
      amount: 20,
    });
    const { id } = await books.reports.save({
      title: "Own",
      ...period,
      expenseIds: [mine.id],
    });
    await books.reports.submit({ id });
    await decide(pmOne, "approve");
    const pay = { id, paidOn: "2026-12-18", method: "cash" as const };
    await expect(books.reports.markPaid(pay)).rejects.toThrow(/your own/);
    await as(9, "admin").reports.markPaid(pay);
  });
});
