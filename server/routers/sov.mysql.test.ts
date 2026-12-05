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

const state = vi.hoisted(() => ({
  d: null as any,
  canEdit: true,
  canFinancials: true,
}));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    requireJobModule: async () => {
      if (!state.canFinancials)
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Missing privilege: project.financials",
        });
      return {};
    },
  };
});
vi.mock("../security/access", () => ({ can: () => state.canEdit }));
vi.mock("../services/events", () => ({ logActivity: vi.fn(async () => {}) }));
vi.mock("./financials", () => ({
  changeOrderTotals: async () => ({ coApproved: 0 }),
}));
import { sovRouter } from "./sov";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)(
  "schedule of values and pay applications against real MySQL",
  () => {
    const name = `keystone_sov_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const raw = sovRouter.createCaller({
      user: {
        id: 7,
        name: "PM",
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
    /** The application as it stands now: these tests act as someone who just opened it. */
    const opened = async (payAppId: number) =>
      (await raw.app({ payAppId })).app.stamp;
    type SaveInput = Omit<Parameters<typeof raw.saveApp>[0], "stamp">;
    type StatusInput = Omit<Parameters<typeof raw.setStatus>[0], "stamp">;
    const stamped = {
      saveApp: async (i: SaveInput) =>
        raw.saveApp({ ...i, stamp: await opened(i.payAppId) }),
      setStatus: async (i: StatusInput) =>
        raw.setStatus({ ...i, stamp: await opened(i.payAppId) }),
    };
    // The tRPC caller is a proxy, so it is wrapped rather than spread.
    const api = new Proxy(raw, {
      get: (target, key) =>
        key in stamped
          ? stamped[key as keyof typeof stamped]
          : Reflect.get(target, key),
    }) as unknown as Omit<typeof raw, keyof typeof stamped> & typeof stamped;
    const Harbor: [string, number][] = [
      ["Mobilization", 28_820],
      ["Courtyard fence, gallery head, gen yard framing", 61_160],
      ["Stair 1 work", 42_451],
      ["Stair 2 work", 120_577],
      ["Stair 3 work", 38_334],
      ["Wall Rails", 28_664],
      ["Rail Returns, clasp, cutting", 47_480],
      ["Loading dock rails", 14_031],
      ["Prefabricated panels/courtyard steel", 72_870],
    ];
    const lineId = async (description: string) =>
      (await api.get({ projectId: 1 })).lines.find(
        line => line.description === description
      )!.id;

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
        for (const statement of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await pool.query(statement);
      }
    }, 60_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      state.canEdit = true;
      state.canFinancials = true;
      for (const table of [
        "pay_app_lines",
        "pay_apps",
        "sov_lines",
        "projects",
      ])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name,contractValue,retainagePct) VALUES(1,1,'26-004','Harbor',454387,5),(2,1,'OTHER','Other',1000,10)"
      );
    });

    it("builds the Harbor schedule of values and reproduces application no. 1", async () => {
      expect(
        await api.addLines({
          projectId: 1,
          section: "base",
          lines: Harbor.map(([description, scheduledValue]) => ({
            description,
            scheduledValue,
          })),
        })
      ).toEqual({ added: 9 });
      const job = await api.get({ projectId: 1 });
      expect(job.lines.map(line => line.itemNo)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9,
      ]);
      expect(job.totals).toEqual({
        base: 454_387,
        changeOrder: 0,
        total: 454_387,
      });
      expect(job.contractValue).toBe(454_387);

      const { id, number } = await api.createApp({
        projectId: 1,
        periodTo: "2026-10-31",
        applicationDate: "2026-10-28",
      });
      expect(number).toBe(1);
      await api.saveApp({
        payAppId: id,
        entries: [
          {
            sovLineId: await lineId("Mobilization"),
            thisPeriod: 6_300,
            stored: 0,
          },
          {
            sovLineId: await lineId("Stair 2 work"),
            thisPeriod: 73_552,
            stored: 0,
          },
        ],
      });
      const { app, sheet } = await api.app({ payAppId: id });
      expect(app).toMatchObject({
        number: 1,
        status: "draft",
        retainagePct: 5,
        periodTo: "2026-10-31",
        isLatest: true,
      });
      expect(sheet.summary).toMatchObject({
        originalSum: 454_387,
        sumToDate: 454_387,
        completedAndStored: 79_852,
        previousCertificates: 0,
      });
      expect(Math.round(sheet.summary.retainage)).toBe(3_993);
      expect(Math.round(sheet.summary.currentPaymentDue)).toBe(75_859);
      expect(Math.round(sheet.summary.balanceToFinish)).toBe(378_528);
      expect(sheet.grand.balance).toBe(374_535);

      // Saving the same line again replaces it; it does not add to it.
      await api.saveApp({
        payAppId: id,
        entries: [
          {
            sovLineId: await lineId("Mobilization"),
            thisPeriod: 6_300,
            stored: 0,
          },
        ],
      });
      expect(
        (await api.app({ payAppId: id })).sheet.summary.completedAndStored
      ).toBe(79_852);
      expect(
        (
          (await pool.query("SELECT COUNT(*) AS n FROM pay_app_lines")) as any
        )[0][0].n
      ).toBe(2);
    });

    it("locks a submitted application and carries it into the next one", async () => {
      await api.addLines({
        projectId: 1,
        section: "base",
        lines: Harbor.map(([description, scheduledValue]) => ({
          description,
          scheduledValue,
        })),
      });
      const first = await api.createApp({
        projectId: 1,
        periodTo: "2026-10-31",
      });
      const stair2 = await lineId("Stair 2 work");
      await api.saveApp({
        payAppId: first.id,
        entries: [{ sovLineId: stair2, thisPeriod: 73_552, stored: 0 }],
      });

      // A second application cannot start on top of an open draft.
      await expect(
        api.createApp({ projectId: 1, periodTo: "2026-11-30" })
      ).rejects.toThrow("still a draft");
      await api.setStatus({ payAppId: first.id, status: "submitted" });
      await expect(
        api.saveApp({
          payAppId: first.id,
          entries: [{ sovLineId: stair2, thisPeriod: 1, stored: 0 }],
        })
      ).rejects.toThrow("marked submitted");
      await expect(api.deleteApp({ payAppId: first.id })).rejects.toThrow(
        "Reopen"
      );

      const second = await api.createApp({
        projectId: 1,
        periodTo: "2026-11-30",
      });
      expect(second.number).toBe(2);
      await api.saveApp({
        payAppId: second.id,
        entries: [{ sovLineId: stair2, thisPeriod: 20_000, stored: 0 }],
      });
      const sheet = (await api.app({ payAppId: second.id })).sheet;
      expect(sheet.rows.find(row => row.sovLineId === stair2)).toMatchObject({
        previous: 73_552,
        thisPeriod: 20_000,
        totalToDate: 93_552,
      });
      expect(sheet.summary.previousCertificates).toBe(69_874.4);
      expect(sheet.summary.currentPaymentDue).toBe(19_000);
      expect((await api.app({ payAppId: second.id })).app.retainagePct).toBe(5);

      // Only the latest application can be reopened or deleted.
      await expect(
        api.setStatus({ payAppId: first.id, status: "draft" })
      ).rejects.toThrow("Only the latest");
      const job = await api.get({ projectId: 1 });
      expect(
        job.apps.map(app => [app.number, app.status, app.isLatest])
      ).toEqual([
        [2, "draft", true],
        [1, "submitted", false],
      ]);
      expect(job.lines.find(line => line.id === stair2)).toMatchObject({
        billedToDate: 93_552,
      });
      await api.deleteApp({ payAppId: second.id });
      await api.setStatus({ payAppId: first.id, status: "draft" });
      expect((await api.get({ projectId: 1 })).apps).toHaveLength(1);
    });

    it("protects billed lines, other jobs and people without rights", async () => {
      await api.addLines({
        projectId: 1,
        section: "base",
        lines: [
          { description: "Mobilization", scheduledValue: 28_820 },
          { description: "Unused", scheduledValue: 100 },
        ],
      });
      await api.saveLine({
        projectId: 2,
        section: "base",
        description: "Other job line",
        scheduledValue: 1_000,
      });
      const mobilization = await lineId("Mobilization");
      const unused = await lineId("Unused");
      const foreign = (await api.get({ projectId: 2 })).lines[0].id;
      await expect(
        api.createApp({ projectId: 1, periodTo: "2026-13-01" })
      ).rejects.toThrow();
      const app = await api.createApp({ projectId: 1, periodTo: "2026-10-31" });
      await api.saveApp({
        payAppId: app.id,
        entries: [{ sovLineId: mobilization, thisPeriod: 6_300, stored: 0 }],
      });

      await expect(
        api.saveApp({
          payAppId: app.id,
          entries: [{ sovLineId: foreign, thisPeriod: 5, stored: 0 }],
        })
      ).rejects.toThrow("does not belong");
      await expect(
        api.saveLine({
          projectId: 2,
          id: mobilization,
          section: "base",
          description: "Hijack",
          scheduledValue: 1,
        })
      ).rejects.toThrow("not found");
      await expect(api.deleteLine({ id: mobilization })).rejects.toThrow(
        "has been billed"
      );
      expect(await api.deleteLine({ id: unused })).toEqual({ ok: true });

      // A change order line is totalled apart from the base contract.
      await api.saveLine({
        projectId: 1,
        section: "change_order",
        description: "CO 1 Door 372-2",
        scheduledValue: 5_000,
      });
      expect((await api.get({ projectId: 1 })).totals).toEqual({
        base: 28_820,
        changeOrder: 5_000,
        total: 33_820,
      });

      state.canEdit = false;
      await expect(
        api.saveLine({
          projectId: 1,
          section: "base",
          description: "No rights",
          scheduledValue: 1,
        })
      ).rejects.toThrow("project.edit");
      await expect(
        api.saveApp({ payAppId: app.id, retainagePct: 0 })
      ).rejects.toThrow("project.edit");
      expect((await api.get({ projectId: 1 })).canEdit).toBe(false);
      state.canFinancials = false;
      await expect(api.get({ projectId: 1 })).rejects.toThrow(
        "project.financials"
      );
      await expect(api.app({ payAppId: app.id })).rejects.toThrow(
        "project.financials"
      );
    });

    it("refuses a pay application before there is a schedule of values", async () => {
      await expect(
        api.createApp({ projectId: 1, periodTo: "2026-10-31" })
      ).rejects.toThrow("Add the schedule of values");
    });

    it("refuses saving or submitting a pay application changed since it was opened", async () => {
      await api.addLines({
        projectId: 1,
        section: "base",
        lines: [{ description: "Mobilization", scheduledValue: 28_820 }],
      });
      const line = await lineId("Mobilization");
      const app = await api.createApp({ projectId: 1, periodTo: "2026-10-31" });
      const mine = await opened(app.id);
      // Someone else bills 6,300 on the same application first.
      await api.saveApp({
        payAppId: app.id,
        entries: [{ sovLineId: line, thisPeriod: 6_300, stored: 0 }],
      });
      await expect(
        raw.saveApp({
          payAppId: app.id,
          stamp: mine,
          entries: [{ sovLineId: line, thisPeriod: 5_000, stored: 0 }],
        })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        raw.setStatus({ payAppId: app.id, status: "submitted", stamp: mine })
      ).rejects.toMatchObject({ code: "CONFLICT" });
      const sheet = (await api.app({ payAppId: app.id })).sheet;
      expect(sheet.rows.find(r => r.sovLineId === line)?.thisPeriod).toBe(
        6_300
      );
      // A save hands back the new fingerprint, so the same screen can submit next.
      const saved = await raw.saveApp({
        payAppId: app.id,
        stamp: await opened(app.id),
        entries: [{ sovLineId: line, thisPeriod: 6_500, stored: 0 }],
      });
      await expect(
        raw.setStatus({
          payAppId: app.id,
          status: "submitted",
          stamp: saved.stamp,
        })
      ).resolves.toEqual({ ok: true });
    });
  }
);
