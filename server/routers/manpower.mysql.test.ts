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
import { manpowerByDay } from "../../shared/manpower";

const state = vi.hoisted(() => ({
  d: null as any,
  security: null as any,
  settings: new Map<string, unknown>(),
}));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../security/guard")>()),
  sec: async () => state.security,
}));
vi.mock("../bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async (key: string, fallback: unknown) =>
    state.settings.get(key) ?? fallback,
  setSetting: async (key: string, value: unknown) =>
    void state.settings.set(key, value),
}));
vi.mock("../services/calendars", () => ({
  getCalendar: async () => ({
    isWorkDay: (day: string) =>
      ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()),
  }),
}));
import { manpowerRouter } from "./manpower";

const url = process.env.POSTING_TEST_MYSQL;
const START = "2026-11-30";
const day = (n: number) =>
  new Date(Date.parse(START) + n * 864e5).toISOString().slice(0, 10);

function person(options: {
  pm?: number[];
  admin?: boolean;
  resourceView?: boolean;
  accessType?: SecurityData["accessType"];
}): SecurityData {
  return {
    userId: 7,
    isAdmin: !!options.admin,
    accessType: options.accessType ?? "full",
    roles: new Map([
      [
        50,
        {
          id: 50,
          key: "pm",
          privileges: new Map([
            ["project.view", "grant"],
            ["project.edit", "grant"],
          ]),
        },
      ],
      [
        51,
        {
          id: 51,
          key: "office",
          privileges: new Map(
            options.resourceView ? [["resource.view", "grant"]] : []
          ),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [{ roleId: 51, scopeType: "global", scopeId: null }],
    pmProjectIds: new Set(options.pm ?? []),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([1, 2, 3].map(id => [id, 1])),
    autoRoleIds: { pm: 50, assignee: null },
  };
}

(url ? describe : describe.skip)(
  "manpower look-ahead against real MySQL",
  () => {
    const name = `keystone_manpower_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const api = manpowerRouter.createCaller({
      user: {
        id: 7,
        name: "Pat Manager",
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
    const board = () => api.board({ start: START });
    const totals = async () => {
      const b = await board();
      return manpowerByDay({
        days: b.days,
        pool: b.pool.map(p => p.id),
        outs: b.outs,
        needs: b.needs,
        otherRequired: b.otherRequired,
      });
    };

    beforeAll(async () => {
      admin = mysql.createPool(url!);
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
      state.d = drizzle(pool);
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort())
        for (const statement of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await pool.query(statement);
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      state.security = person({ pm: [1, 2] });
      state.settings.clear();
      state.settings.set("manpower", { roleIds: [1, 2] });
      await pool.query("SET FOREIGN_KEY_CHECKS=0");
      for (const table of [
        "manpower_needs",
        "manpower_out",
        "time_entries",
        "users",
        "job_roles",
        "projects",
      ])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query("SET FOREIGN_KEY_CHECKS=1");
      await pool.query(
        "INSERT INTO job_roles(id,name) VALUES(1,'Journeyman Ironworker'),(2,'Foreman'),(3,'Project Manager')"
      );
      await pool.query(
        `INSERT INTO users(id,openId,name,jobRoleId,isActive) VALUES
        (7,'u7','Pat Manager',3,1),
        (11,'u11','Alex',1,1),(12,'u12','Blake',1,1),(13,'u13','Casey',1,1),
        (14,'u14','Drew',2,1),(15,'u15','Eli',1,0),(16,'u16','Fran',NULL,1)`
      );
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'25-101','Riverside','active'),(2,1,'25-102','Hilltop','active'),(3,1,'25-103','Other PM','active')"
      );
    });

    it("counts available people straight from the register: active, in a counted role", async () => {
      const b = await board();
      expect(b.days).toHaveLength(21);
      expect(b.days[0]).toBe(START);
      // Not the PM (role not counted), not the inactive ironworker, not the person with no role.
      expect(b.pool.map(p => p.name)).toEqual([
        "Alex",
        "Blake",
        "Casey",
        "Drew",
      ]);
      expect(b.workDays.slice(0, 7)).toEqual([
        true,
        true,
        true,
        true,
        true,
        false,
        false,
      ]);
      expect((await totals())[0]).toMatchObject({
        pool: 4,
        available: 4,
        required: 0,
        remaining: 4,
      });
    });

    it("follows the register: a new hire and a deactivation change the count at once", async () => {
      await pool.query(
        "INSERT INTO users(id,openId,name,jobRoleId,isActive) VALUES(20,'u20','Gale',1,1)"
      );
      expect((await board()).pool).toHaveLength(5);
      await pool.query("UPDATE users SET isActive=0 WHERE id IN (11,12)");
      expect((await board()).pool.map(p => p.name)).toEqual([
        "Casey",
        "Drew",
        "Gale",
      ]);
      await pool.query("UPDATE users SET jobRoleId=3 WHERE id=13");
      expect((await board()).pool.map(p => p.name)).toEqual(["Drew", "Gale"]);
    });

    it("draws each job's need from the pool and shows the shortage", async () => {
      await api.setNeeds({
        cells: [
          { projectId: 1, day: day(0), headcount: 3 },
          { projectId: 2, day: day(0), headcount: 3 },
          { projectId: 1, day: day(1), headcount: 2 },
        ],
      });
      const result = await totals();
      expect(result[0]).toMatchObject({
        available: 4,
        required: 6,
        remaining: -2,
        short: true,
      });
      expect(result[1]).toMatchObject({
        required: 2,
        remaining: 2,
        short: false,
      });
      expect(
        await pool
          .query(
            "SELECT projectId,headcount,updatedBy FROM manpower_needs ORDER BY id"
          )
          .then(r => r[0])
      ).toEqual([
        { projectId: 1, headcount: 3, updatedBy: 7 },
        { projectId: 2, headcount: 3, updatedBy: 7 },
        { projectId: 1, headcount: 2, updatedBy: 7 },
      ]);
    });

    it("changes a need in place and clears it with a blank or a zero", async () => {
      await api.setNeeds({
        cells: [{ projectId: 1, day: day(0), headcount: 3 }],
      });
      await api.setNeeds({
        cells: [{ projectId: 1, day: day(0), headcount: 5 }],
      });
      expect((await board()).needs).toEqual([
        { projectId: 1, day: day(0), headcount: 5 },
      ]);
      await api.setNeeds({
        cells: [
          { projectId: 1, day: day(0), headcount: null },
          { projectId: 2, day: day(0), headcount: 0 },
        ],
      });
      expect((await board()).needs).toEqual([]);
    });

    it("counts another manager's needs in the total without showing their job as editable", async () => {
      await pool.query(
        `INSERT INTO manpower_needs(projectId,day,headcount) VALUES(3,'${day(0)}',2)`
      );
      await api.setNeeds({
        cells: [{ projectId: 1, day: day(0), headcount: 3 }],
      });
      const b = await board();
      // Job 3 is visible to a PM only through a role; here nothing grants it.
      expect(b.projects.map(p => p.id)).toEqual([1, 2]);
      expect(b.otherRequired).toEqual({ [day(0)]: 2 });
      expect((await totals())[0]).toMatchObject({
        required: 5,
        remaining: -1,
        short: true,
      });
      await expect(
        api.setNeeds({ cells: [{ projectId: 3, day: day(0), headcount: 1 }] })
      ).rejects.toThrow(/may not plan manpower for one of these jobs/);
    });

    it("takes people marked out off those days, and puts them back", async () => {
      await api.setOut({
        userId: 11,
        days: [day(0), day(1)],
        out: true,
        reason: "Vacation",
      });
      await api.setOut({ userId: 12, days: [day(0)], out: true });
      // Marking the same day twice does not count twice.
      await api.setOut({
        userId: 12,
        days: [day(0)],
        out: true,
        reason: "Training",
      });
      let result = await totals();
      expect(result[0]).toMatchObject({ out: 2, available: 2 });
      expect(result[1]).toMatchObject({ out: 1, available: 3 });
      expect((await board()).outs.find(o => o.userId === 12)).toMatchObject({
        reason: "Training",
      });
      await api.setOut({ userId: 11, days: [day(0)], out: false });
      result = await totals();
      expect(result[0]).toMatchObject({ out: 1, available: 3 });
      expect(result[1]).toMatchObject({ out: 1 });
      await expect(
        api.setOut({ userId: 7, days: [day(0)], out: true })
      ).rejects.toThrow(/not counted as field manpower/);
    });

    it("stops counting a marked-out person who leaves the pool", async () => {
      await api.setOut({ userId: 11, days: [day(0)], out: true });
      await pool.query("UPDATE users SET isActive=0 WHERE id=11");
      const b = await board();
      expect(b.outs).toEqual([]);
      expect((await totals())[0]).toMatchObject({
        pool: 3,
        out: 0,
        available: 3,
      });
    });

    it("lets only an administrator choose which roles count", async () => {
      await expect(api.setRoles({ roleIds: [1] })).rejects.toThrow(
        /Only an administrator/
      );
      state.security = person({ admin: true });
      await api.setRoles({ roleIds: [1, 1] });
      expect(state.settings.get("manpower")).toEqual({ roleIds: [1] });
      const b = await board();
      expect(b.roles.filter(r => r.counted).map(r => r.name)).toEqual([
        "Journeyman Ironworker",
      ]);
      expect(b.pool.map(p => p.name)).toEqual(["Alex", "Blake", "Casey"]);
      expect(b.canConfigure).toBe(true);
      await expect(api.setRoles({ roleIds: [99] })).rejects.toThrow(
        /no longer exists/
      );
    });

    it("with no roles chosen, nobody is counted and the board says who can fix it", async () => {
      state.settings.clear();
      const b = await board();
      expect(b.pool).toEqual([]);
      expect(b.roles.every(r => !r.counted)).toBe(true);
      expect(b.canConfigure).toBe(false);
    });

    it("ignores a counted role that was deleted", async () => {
      state.settings.set("manpower", { roleIds: [1, 99] });
      expect((await board()).pool.map(p => p.name)).toEqual([
        "Alex",
        "Blake",
        "Casey",
      ]);
    });

    it("shows how many people actually worked each job on days with hours", async () => {
      await pool.query(
        `INSERT INTO time_entries(userId,projectId,entryDate,hours,state,source) VALUES
        (11,1,'${day(0)}',8,'approved','crew'),(11,1,'${day(0)}',2,'approved','crew'),
        (12,1,'${day(0)}',8,'approved','daily_report'),(13,1,'${day(0)}',8,'saved','timesheet'),
        (11,2,'${day(1)}',8,'submitted','timesheet')`
      );
      expect(
        (await board()).worked.sort((a, b) => a.projectId - b.projectId)
      ).toEqual([
        { projectId: 1, day: day(0), people: 2 },
        { projectId: 2, day: day(1), people: 1 },
      ]);
    });

    it("keeps a closed job's plan visible but no longer editable", async () => {
      await api.setNeeds({
        cells: [{ projectId: 2, day: day(0), headcount: 2 }],
      });
      await pool.query("UPDATE projects SET state='closed' WHERE id=2");
      const b = await board();
      expect(b.projects.find(p => p.id === 2)).toMatchObject({
        open: false,
        canEdit: false,
      });
      await expect(
        api.setNeeds({ cells: [{ projectId: 2, day: day(0), headcount: 3 }] })
      ).rejects.toThrow(/Hilltop is not an active job/);
    });

    it("is open to project managers and resource viewers, read-only for viewers, closed to others", async () => {
      state.security = person({ resourceView: true });
      const viewer = await board();
      expect(viewer.projects).toEqual([]);
      expect(viewer.canMarkOut).toBe(false);
      await expect(
        api.setOut({ userId: 11, days: [day(0)], out: true })
      ).rejects.toThrow(/for people who plan manpower/);
      state.security = person({});
      await expect(board()).rejects.toThrow(/open to project managers/);
      state.security = person({ pm: [1], accessType: "timesheet" });
      await expect(board()).rejects.toThrow(/access type/);
    });

    it("removes a job's plan with the job, and a person's days out with the person", async () => {
      await api.setNeeds({
        cells: [{ projectId: 2, day: day(0), headcount: 2 }],
      });
      await api.setOut({ userId: 11, days: [day(0)], out: true });
      await pool.query("DELETE FROM projects WHERE id=2");
      await pool.query("DELETE FROM users WHERE id=11");
      expect(
        (await pool.query("SELECT COUNT(*) n FROM manpower_needs"))[0]
      ).toEqual([{ n: 0 }]);
      expect(
        (await pool.query("SELECT COUNT(*) n FROM manpower_out"))[0]
      ).toEqual([{ n: 0 }]);
    });

    it("refuses headcounts that are not whole numbers from 0 to 500", async () => {
      for (const headcount of [-1, 2.5, 501])
        await expect(
          api.setNeeds({ cells: [{ projectId: 1, day: day(0), headcount }] })
        ).rejects.toThrow();
    });
  }
);
