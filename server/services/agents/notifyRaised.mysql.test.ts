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
import type { SecurityData } from "../../security/access";

const state = vi.hoisted(() => ({
  d: null as any,
  settings: new Map<string, unknown>(),
  sent: [] as { userIds: number[]; title: string; kind: string }[],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
/** Admin 1 sees everything; Pat (7) is PM on job 1 only; Alex (11) sees no job. */
function securityFor(user: { id: number; role?: string }): SecurityData {
  const jobs = user.id === 7 ? [1] : [];
  return {
    userId: user.id,
    isAdmin: user.role === "admin",
    accessType: user.id === 11 ? "team_member" : "full",
    roles: new Map([
      [
        50,
        {
          id: 50,
          key: "pm",
          privileges: new Map(
            ["project.view", "project.edit", "time.approve"].map(p => [
              p,
              "grant",
            ])
          ),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [],
    pmProjectIds: new Set(jobs),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([1, 2].map(id => [id, 1])),
    autoRoleIds: { pm: 50, assignee: null },
  };
}
vi.mock("../../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../../security/guard")>()),
  loadSecurity: async (user: { id: number; role?: string }) =>
    securityFor(user),
}));
vi.mock("../../bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async (key: string, fallback: unknown) =>
    state.settings.has(key) ? state.settings.get(key) : fallback,
  setSetting: async (key: string, value: unknown) =>
    void state.settings.set(key, value),
}));
vi.mock("../calendars", () => ({ orgToday: async () => "2026-12-09" }));
vi.mock("../events", () => ({
  notifyUsers: async (
    userIds: number[],
    n: { title: string },
    kind: string
  ) => {
    state.sent.push({ userIds, title: n.title, kind });
    return userIds;
  },
}));
import { NOTIFY_ON_RAISE, runAgents } from "./index";
import { MAX_PER_PERSON, notifyRaised } from "./notifyRaised";

const url = process.env.POSTING_TEST_MYSQL;

(url ? describe : describe.skip)(
  "agent flags reach the notification bell (real MySQL)",
  () => {
    const name = `keystone_agent_notify_${Date.now()}`;
    let admin: Pool, pool: Pool;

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
      state.settings.clear();
      state.sent = [];
      await pool.query("SET FOREIGN_KEY_CHECKS=0");
      for (const table of [
        "agent_events",
        "agent_items",
        "user_prefs",
        "task_assignments",
        "tasks",
        "users",
        "projects",
      ])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query("SET FOREIGN_KEY_CHECKS=1");
      await pool.query(
        `INSERT INTO users(id,openId,name,isActive,role) VALUES
        (1,'u1','Owner Admin',1,'admin'),(7,'u7','Pat Manager',1,'user'),(11,'u11','Alex',1,'user'),
        (12,'u12','Gone Admin',0,'admin')`
      );
      // Job 1 has a PM; job 2 has none, so its flags go to the active admins.
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId,deadline,projectedFinish) VALUES
        (1,1,'25-101','Riverside','active',7,'2026-12-20','2026-12-30'),
        (2,1,'25-102','Hilltop','active',NULL,'2026-12-20','2026-12-30')`
      );
      await pool.query(
        `INSERT INTO tasks(id,projectId,name,status,finishDate,startDate,percentComplete,isCritical,kind) VALUES
        (100,1,'Set columns grid A','in_progress','2026-12-01','2026-11-24',40,1,'task'),
        (200,2,'Set columns grid H','in_progress','2026-12-01','2026-11-24',40,1,'task')`
      );
      await pool.query(
        "INSERT INTO task_assignments(taskId,userId) VALUES(100,11),(200,11)"
      );
    });

    it("notifies the owner when a flag is raised, and only once", async () => {
      await runAgents({ force: true });
      const raised = (
        (await pool.query(
          "SELECT projectId, severity, action IS NOT NULL AS act FROM agent_items WHERE status='open'"
        )) as any[]
      )[0] as { projectId: number; severity: string; act: number }[];
      const worth = raised.filter(r => r.severity === "high" || r.act);
      expect(worth.length).toBeGreaterThan(0);
      // Before the fix nothing reached the bell: state.sent stayed empty after every run.
      expect(state.sent.length).toBeGreaterThan(0);
      for (const s of state.sent) {
        expect(s.userIds).toHaveLength(1);
        expect(s.title).toMatch(/^Agent flag: |more agent flag/);
      }
      const to = (id: number) => state.sent.filter(s => s.userIds[0] === id);
      // Job 1's flags go to its PM; job 2's to the active admin; Alex and the inactive admin get nothing.
      expect(to(7).length).toBe(
        Math.min(worth.filter(r => r.projectId === 1).length, MAX_PER_PERSON)
      );
      expect(to(1).length).toBeGreaterThan(0);
      expect(to(11)).toEqual([]);
      expect(to(12)).toEqual([]);
      // The same flags on the next run are not news.
      state.sent = [];
      await runAgents({ force: true });
      expect(state.sent).toEqual([]);
    });

    it("can be switched off for the company", async () => {
      state.settings.set(NOTIFY_ON_RAISE, false);
      await runAgents({ force: true });
      expect(state.sent).toEqual([]);
      expect(
        ((await pool.query("SELECT COUNT(*) n FROM agent_items")) as any)[0][0]
          .n
      ).toBeGreaterThan(0);
    });

    it("skips low flags, hides what a person cannot see, and caps a burst", async () => {
      const values = Array.from(
        { length: MAX_PER_PERSON + 3 },
        (_, i) =>
          `('delivery','k${i}','late',1,'high','Load ${i} late','w',${90 - i},NULL)`
      );
      values.push(
        `('schedule','low1','deadline',1,'low','Low thing','w',5,NULL)`,
        `('financial','fin1','margin',1,'high','Margin slipping','w',80,NULL)`
      );
      await pool.query(
        `INSERT INTO agent_items(agent,dedupeKey,rule,projectId,severity,title,why,score,ownerUserId) VALUES ${values.join(",")}`
      );
      await pool.query(
        "UPDATE agent_items SET financial=1 WHERE dedupeKey='fin1'"
      );
      const ids = (
        ((await pool.query("SELECT id FROM agent_items")) as any)[0] as {
          id: number;
        }[]
      ).map(r => r.id);
      const sent = await notifyRaised(state.d, ids);
      // Pat: the top five loads one by one, then one line for the other three. No low flag, no financial flag.
      expect(sent.get(7)).toBe(MAX_PER_PERSON + 1);
      const titles = state.sent.map(s => s.title);
      expect(titles.slice(0, 2)).toEqual([
        "Agent flag: Load 0 late",
        "Agent flag: Load 1 late",
      ]);
      expect(titles.at(-1)).toBe("3 more agent flags raised");
      expect(titles.join()).not.toMatch(/Low thing|Margin/);
      expect(state.sent[0].kind).toBe("delivery_late");
    });

    it("leaves out flags in a category the person switched off, summary included", async () => {
      await pool.query(
        `INSERT INTO user_prefs(userId,prefs) VALUES(7,'{"notifications":{"events":{"delivery_late":false}}}')`
      );
      const values = Array.from(
        { length: MAX_PER_PERSON + 3 },
        (_, i) =>
          `('delivery','k${i}','late',1,'high','Load ${i} late','w',${90 - i},NULL)`
      );
      values.push(
        `('logs','r1','overdue',1,'high','RFI-001 past due','w',50,NULL)`
      );
      await pool.query(
        `INSERT INTO agent_items(agent,dedupeKey,rule,projectId,severity,title,why,score,ownerUserId) VALUES ${values.join(",")}`
      );
      const ids = (
        ((await pool.query("SELECT id FROM agent_items")) as any)[0] as {
          id: number;
        }[]
      ).map(r => r.id);
      await notifyRaised(state.d, ids);
      expect(state.sent.map(s => s.title)).toEqual([
        "Agent flag: RFI-001 past due",
      ]);
    });
  }
);
