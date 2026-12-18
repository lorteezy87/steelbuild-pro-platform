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
  security: null as any,
  settings: new Map<string, unknown>(),
  sent: [] as { userIds: unknown[]; title: string }[],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
vi.mock("../../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../../security/guard")>()),
  sec: async () => state.security,
}));
vi.mock("../../bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async (key: string, fallback: unknown) =>
    state.settings.get(key) ?? fallback,
  setSetting: async (key: string, value: unknown) =>
    void state.settings.set(key, value),
}));
vi.mock("../calendars", () => ({ orgToday: async () => "2026-12-09" }));
vi.mock("../events", () => ({
  notifyUsers: async (userIds: number[], n: { title: string }) => {
    state.sent.push({ userIds, title: n.title });
    return userIds;
  },
}));
import { agentsRouter } from "../../routers/agents";
import { runAgents } from "./index";

const url = process.env.POSTING_TEST_MYSQL;

/** A person with the given privileges on jobs 1 and 2. */
function person(privs: string[], admin = false): SecurityData {
  return {
    userId: 7,
    isAdmin: admin,
    accessType: "full",
    roles: new Map([
      [
        50,
        {
          id: 50,
          key: "pm",
          privileges: new Map(privs.map(p => [p, "grant"])),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [],
    pmProjectIds: new Set([1, 2]),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([1, 2].map(id => [id, 1])),
    autoRoleIds: { pm: 50, assignee: null },
  };
}
const PM = [
  "project.view",
  "project.edit",
  "task.progress",
  "time.approve",
  "dailyreport.approve",
];

(url ? describe : describe.skip)("project agents against real MySQL", () => {
  const name = `keystone_agents_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = agentsRouter.createCaller({
    user: {
      id: 7,
      name: "Pat Manager",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);
  const rows = async () =>
    (
      await pool.query(
        "SELECT agent, rule, status, severity, title FROM agent_items ORDER BY agent, rule, id"
      )
    )[0] as {
      agent: string;
      rule: string;
      status: string;
      severity: string;
      title: string;
    }[];
  const find = async (rule: string) => {
    const h = await api.home();
    return [...h.needsYou, ...h.risks].find(i => i.rule === rule)!;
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
    state.security = person(PM);
    state.settings.clear();
    state.sent = [];
    await pool.query("SET FOREIGN_KEY_CHECKS=0");
    for (const table of [
      "agent_items",
      "task_assignments",
      "tasks",
      "daily_reports",
      "crew_roster",
      "time_entries",
      "manpower_out",
      "users",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query("SET FOREIGN_KEY_CHECKS=1");
    await pool.query(
      "INSERT INTO users(id,openId,name,isActive) VALUES(7,'u7','Pat Manager',1),(11,'u11','Alex',1),(12,'u12','Blake',1)"
    );
    await pool.query(
      `INSERT INTO projects(id,workspaceId,code,name,state,managerId,deadline,projectedFinish) VALUES
      (1,1,'25-101','Riverside','active',7,'2026-12-20','2026-12-30'),
      (2,1,'25-102','Hilltop','on_hold',7,'2026-12-01','2026-12-30')`
    );
    // Job 1: a critical task a week late, and a sequence two days out with no release checklist.
    await pool.query(
      `INSERT INTO tasks(id,projectId,name,status,finishDate,startDate,percentComplete,isCritical,kind) VALUES
      (100,1,'Set columns grid A','in_progress','2026-12-01','2026-11-24',40,1,'task'),
      (101,1,'Sequence 2','not_started','2026-12-18','2026-12-11',0,0,'sequence'),
      (200,2,'On hold job task','in_progress','2026-11-01','2026-10-24',10,0,'task')`
    );
    await pool.query(
      "INSERT INTO task_assignments(taskId,userId) VALUES(100,11)"
    );
    // Last report Friday; nothing for Tuesday the 8th.
    await pool.query(
      "INSERT INTO daily_reports(projectId,reportDate,foremanId,status) VALUES(1,'2026-12-04',12,'submitted')"
    );
    // Both on the roster this week; Alex logged Monday and Tuesday, Blake nothing.
    await pool.query(
      "INSERT INTO crew_roster(weekStart,userId,projectId) VALUES('2026-12-07',11,1),('2026-12-07',12,1)"
    );
    await pool.query(
      `INSERT INTO time_entries(userId,projectId,entryDate,hours,state) VALUES
      (11,1,'2026-12-07',8,'saved'),(11,1,'2026-12-08',8,'saved'),
      (11,1,'2026-12-01',8,'saved'),(12,1,'2026-12-02',9,'submitted')`
    );
  });

  it("raises each rule once, on active jobs only", async () => {
    await runAgents({ force: true });
    expect(await rows()).toEqual([
      expect.objectContaining({ agent: "crew", rule: "daily_report" }),
      expect.objectContaining({
        agent: "crew",
        rule: "no_hours",
        title: "Blake: no hours for 2 days",
      }),
      expect.objectContaining({ agent: "crew", rule: "unapproved" }),
      expect.objectContaining({
        agent: "crew",
        rule: "unsubmitted",
        title: "Alex: 8 h saved, not submitted",
      }),
      expect.objectContaining({
        agent: "schedule",
        rule: "deadline",
        severity: "high",
      }),
      expect.objectContaining({
        agent: "schedule",
        rule: "overdue",
        severity: "high",
        title: "1 task is past finish",
      }),
      expect.objectContaining({
        agent: "schedule",
        rule: "sequence",
        severity: "high",
        title: "Sequence 2 starts in 2 days with 1 open item",
      }),
      // The same sequence has nobody on it or on any task under it.
      expect.objectContaining({
        agent: "schedule",
        rule: "unassigned",
        severity: "high",
        title: "Sequence 2 starts in 2 days with nobody assigned",
      }),
    ]);
    // Runs again without adding rows, and is throttled when not forced.
    await runAgents({ force: true });
    expect(await rows()).toHaveLength(8);
    expect(await runAgents()).toBeNull();
    const h = await api.home();
    expect(h.health).toEqual({ active: 1, at_risk: 1, watch: 0, healthy: 0 });
    expect(h.risks.map(i => i.rule)).toEqual(["deadline"]);
    expect(h.needsYou).toHaveLength(7);
  });

  it("runs an approved action once and records who approved it", async () => {
    await runAgents({ force: true });
    const late = await find("overdue");
    expect(late.actionLabel).toBe("Remind 2 people");
    const r = await api.decide({ id: late.id, decision: "approve" });
    expect(r).toEqual({ status: "done", result: "Notified 2 people." });
    expect(state.sent).toEqual([
      { userIds: [11, 7], title: "25-101: tasks past finish" },
    ]);
    await expect(
      api.decide({ id: late.id, decision: "approve" })
    ).rejects.toThrow(/already decided/);
    const h = await api.home();
    expect(h.line).toMatch(/carried out 1 thing you approved/);
    expect(h.recent[0]).toMatchObject({
      id: late.id,
      status: "done",
      decidedByName: "Pat Manager",
    });
    // Still late on the next run: approved stays approved, no second nag.
    await runAgents({ force: true });
    expect((await rows()).find(x => x.rule === "overdue")?.status).toBe("done");
  });

  it("keeps a dismissal while the condition holds, and clears rows whose condition is gone", async () => {
    await runAgents({ force: true });
    const hours = await find("no_hours");
    await api.decide({ id: hours.id, decision: "dismiss" });
    await runAgents({ force: true });
    expect((await rows()).find(x => x.rule === "no_hours")?.status).toBe(
      "dismissed"
    );
    // Blake's hours come in and the task is finished: both clear.
    await pool.query(
      "INSERT INTO time_entries(userId,projectId,entryDate,hours,state) VALUES(12,1,'2026-12-07',8,'saved'),(12,1,'2026-12-08',8,'saved')"
    );
    await pool.query(
      "UPDATE tasks SET status='done', percentComplete=100 WHERE id=100"
    );
    await runAgents({ force: true });
    const now = await rows();
    expect(now.find(x => x.rule === "no_hours")?.status).toBe("resolved");
    expect(now.find(x => x.rule === "overdue")?.status).toBe("resolved");
    expect((await api.home()).needsYou.map(i => i.rule)).not.toContain(
      "overdue"
    );
  });

  it("shows proposals only to people who may decide them, and hides jobs they cannot see", async () => {
    await runAgents({ force: true });
    // May view the job but not approve time or progress: everything is something to watch.
    state.security = person(["project.view"]);
    const h = await api.home();
    expect(h.needsYou).toEqual([]);
    expect(h.risks).toHaveLength(8);
    await expect(
      api.decide({ id: h.risks[0].id, decision: "dismiss" })
    ).rejects.toThrow(/cannot decide/);
    // No view on the job at all.
    state.security = person([]);
    expect((await api.home()).risks).toEqual([]);
  });
});
