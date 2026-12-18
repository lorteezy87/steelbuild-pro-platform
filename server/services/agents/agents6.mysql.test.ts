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
  today: "2026-12-09",
  settings: new Map<string, unknown>(),
  privs: ["project.view", "project.edit", "task.progress", "time.approve"],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
/** Admin 1 sees everything; Pat (7) is PM on jobs 1 and 3 with `state.privs`. */
function securityFor(user: { id: number; role?: string }): SecurityData {
  return {
    userId: user.id,
    isAdmin: user.role === "admin",
    accessType: "full",
    roles: new Map([
      [
        50,
        {
          id: 50,
          key: "pm",
          privileges: new Map(state.privs.map(p => [p, "grant"])),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [],
    pmProjectIds: new Set(user.id === 7 ? [1, 3] : []),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([1, 2, 3].map(id => [id, 1])),
    autoRoleIds: { pm: 50, assignee: null },
  };
}
vi.mock("../../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../../security/guard")>()),
  sec: async (ctx: { user: { id: number; role?: string } }) =>
    securityFor(ctx.user),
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
vi.mock("../calendars", () => ({ orgToday: async () => state.today }));
vi.mock("../events", () => ({ notifyUsers: async (ids: number[]) => ids }));
import { agentsRouter } from "../../routers/agents";
import { runAgents } from "./index";
import { THRESHOLDS_SETTING } from "./settings";

const url = process.env.POSTING_TEST_MYSQL;

(url ? describe : describe.skip)("new agent rules against real MySQL", () => {
  const name = `keystone_agents6_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const pat = agentsRouter.createCaller({
    user: {
      id: 7,
      name: "Pat Manager",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);
  /** Open findings of one rule, as the store holds them. */
  const found = async (agent: string, rule: string) =>
    (
      (
        await pool.query(
          "SELECT projectId, severity, title, detail, needBy, action FROM agent_items WHERE agent=? AND rule=? AND status='open' ORDER BY id",
          [agent, rule]
        )
      )[0] as any[]
    ).map(r => ({
      ...r,
      action: typeof r.action === "string" ? JSON.parse(r.action) : r.action,
    }));
  const run = () => runAgents({ force: true });

  beforeAll(async () => {
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({
      uri: uri.toString(),
      connectionLimit: 4,
      dateStrings: true,
    });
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
    state.today = "2026-12-09";
    state.settings.clear();
    state.privs = [
      "project.view",
      "project.edit",
      "task.progress",
      "time.approve",
    ];
    await pool.query("SET FOREIGN_KEY_CHECKS=0");
    for (const table of [
      "agent_events",
      "agent_items",
      "agent_job_mutes",
      "agent_rule_settings",
      "certifications",
      "crew_roster",
      "equipment_bookings",
      "equipment",
      "task_dependencies",
      "task_assignments",
      "tasks",
      "users",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query("SET FOREIGN_KEY_CHECKS=1");
    await pool.query(
      `INSERT INTO users(id,openId,name,isActive,role) VALUES
        (1,'u1','Avery Admin',1,'admin'),(7,'u7','Pat Manager',1,'user'),
        (11,'u11','Alex',1,'user'),(12,'u12','Blake',1,'user')`
    );
    await pool.query(
      `INSERT INTO projects(id,workspaceId,code,name,state,managerId) VALUES
        (1,1,'25-101','Riverside','active',7),(3,1,'25-103','Lakeside','active',7),
        (2,1,'25-102','Hilltop','on_hold',7)`
    );
  });
  const task = (
    id: number,
    projectId: number,
    name: string,
    start: string,
    finish: string,
    over: {
      status?: string;
      pct?: number;
      kind?: string;
      parentId?: number;
    } = {}
  ) =>
    pool.query(
      "INSERT INTO tasks(id,projectId,name,status,startDate,finishDate,percentComplete,kind,parentId) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        id,
        projectId,
        name,
        over.status ?? "not_started",
        start,
        finish,
        over.pct ?? 0,
        over.kind ?? "task",
        over.parentId ?? null,
      ]
    );

  it("flags work starting behind a predecessor that will not be done", async () => {
    await task(100, 1, "Set columns", "2026-12-01", "2026-12-12", {
      status: "in_progress",
      pct: 40,
    });
    await task(101, 1, "Set beams", "2026-12-11", "2026-12-15");
    // Finishes the day before its successor starts: clear.
    await task(102, 1, "Bolt up", "2026-12-08", "2026-12-10", {
      status: "in_progress",
      pct: 50,
    });
    await task(103, 1, "Plumb and align", "2026-12-11", "2026-12-12");
    // Outside the window.
    await task(104, 1, "Deck", "2026-12-30", "2027-01-05");
    await pool.query(
      "INSERT INTO task_dependencies(predecessorId,successorId,type,lagDays) VALUES(100,101,'FS',0),(102,103,'FS',0),(100,104,'FS',0)"
    );
    await pool.query(
      "INSERT INTO task_assignments(taskId,userId) VALUES(100,11),(101,12)"
    );
    await run();
    const rows = await found("schedule", "blocked");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: 1,
      severity: "high",
      title: "Set beams starts in 2 days behind Set columns",
      needBy: "2026-12-09",
    });
    expect(
      rows[0].action.userIds.sort((a: number, b: number) => a - b)
    ).toEqual([7, 11, 12]);
    // The predecessor is finished: it clears.
    await pool.query(
      "UPDATE tasks SET status='done', percentComplete=100 WHERE id=100"
    );
    await run();
    expect(await found("schedule", "blocked")).toEqual([]);
  });

  it("flags a sequence starting with nobody on it or under it", async () => {
    await task(200, 1, "Sequence 1", "2026-12-14", "2026-12-20", {
      kind: "sequence",
    });
    // Staffed through a task under it.
    await task(210, 1, "Sequence 2", "2026-12-14", "2026-12-20", {
      kind: "sequence",
    });
    await task(211, 1, "Set steel", "2026-12-14", "2026-12-18", {
      parentId: 210,
    });
    await pool.query(
      "INSERT INTO task_assignments(taskId,userId) VALUES(211,11)"
    );
    // Equipment alone is not someone doing the work.
    await task(220, 3, "Sequence A", "2026-12-12", "2026-12-20", {
      kind: "sequence",
    });
    await pool.query("INSERT INTO equipment(id,name) VALUES(5,'RT crane 90t')");
    await pool.query(
      "INSERT INTO task_assignments(taskId,equipmentId) VALUES(220,5)"
    );
    await pool.query(
      "INSERT INTO equipment_bookings(equipmentId,projectId,startDate,endDate) VALUES(5,3,'2026-12-12','2026-12-20')"
    );
    await run();
    const rows = await found("schedule", "unassigned");
    expect(rows.map(r => [r.projectId, r.severity, r.title])).toEqual([
      [1, "high", "Sequence 1 starts in 5 days with nobody assigned"],
      [3, "high", "Sequence A starts in 3 days with nobody assigned"],
    ]);
    await pool.query(
      "INSERT INTO task_assignments(taskId,userId) VALUES(200,12)"
    );
    await run();
    expect(
      (await found("schedule", "unassigned")).map(r => r.projectId)
    ).toEqual([3]);
  });

  it("flags equipment on a task with no booking for all of its days", async () => {
    await pool.query(
      "INSERT INTO equipment(id,name) VALUES(5,'RT crane 90t'),(6,'Boom lift 60ft')"
    );
    await task(300, 1, "Set roof steel", "2026-12-14", "2026-12-18");
    await pool.query(
      "INSERT INTO task_assignments(taskId,equipmentId) VALUES(300,5),(300,6)"
    );
    // The crane is booked for part of the task; the lift for all of it.
    await pool.query(
      `INSERT INTO equipment_bookings(equipmentId,projectId,startDate,endDate,status) VALUES
        (5,1,'2026-12-14','2026-12-16','planned'),(6,1,'2026-12-12','2026-12-19','confirmed')`
    );
    await run();
    let rows = await found("equipment", "unbooked");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: 1,
      severity: "high",
      title: "RT crane 90t is not booked for Set roof steel",
      detail: "Dec 14 to Dec 18",
    });
    // A second booking picks up where the first ends.
    await pool.query(
      "INSERT INTO equipment_bookings(equipmentId,projectId,startDate,endDate,status) VALUES(5,1,'2026-12-17','2026-12-18','planned')"
    );
    await run();
    expect(await found("equipment", "unbooked")).toEqual([]);
    // A cancelled booking holds nothing.
    await pool.query(
      "UPDATE equipment_bookings SET status='cancelled' WHERE equipmentId=6"
    );
    await run();
    rows = await found("equipment", "unbooked");
    expect(rows.map(r => r.title)).toEqual([
      "Boom lift 60ft is not booked for Set roof steel",
    ]);
  });

  it("flags one machine booked on two jobs for the same days, once", async () => {
    await pool.query("INSERT INTO equipment(id,name) VALUES(5,'RT crane 90t')");
    await pool.query(
      `INSERT INTO equipment_bookings(id,equipmentId,projectId,startDate,endDate,status) VALUES
        (1,5,1,'2026-12-14','2026-12-18','planned'),
        (2,5,3,'2026-12-17','2026-12-22','confirmed'),
        (3,5,1,'2026-12-28','2026-12-29','planned'),
        (4,5,3,'2026-12-10','2026-12-11','released')`
    );
    await run();
    const rows = await found("equipment", "overlap");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: 1,
      severity: "medium",
      title: "RT crane 90t is booked on two jobs Dec 17 to Dec 18",
      detail: "25-101 and 25-103",
    });
    await pool.query(
      "UPDATE equipment_bookings SET startDate='2026-12-19' WHERE id=2"
    );
    await run();
    expect(await found("equipment", "overlap")).toEqual([]);
  });

  it("flags an expired or expiring certification on rostered crew, to people who keep certifications", async () => {
    // Alex is on this week's roster for job 1; Blake is not on any roster.
    await pool.query(
      "INSERT INTO crew_roster(weekStart,userId,projectId) VALUES('2026-12-07',11,1),('2026-11-30',12,1)"
    );
    await pool.query(
      `INSERT INTO certifications(userId,kind,expiresOn) VALUES
        (11,'rigger','2026-12-20'),(11,'osha30','2027-06-01'),(11,'mewp',NULL),(12,'rigger','2026-12-01')`
    );
    await run();
    let rows = await found("safety", "cert_expiring");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      projectId: 1,
      severity: "medium",
      title: "Alex: 1 certification expires soon",
      detail: "Qualified rigger",
      needBy: "2026-12-20",
    });
    expect(
      rows[0].action.userIds.sort((a: number, b: number) => a - b)
    ).toEqual([7, 11]);
    // The PM answers for it, not the person named: they can see the card, the person usually cannot.
    const [[owner]] = (await pool.query(
      "SELECT ownerUserId FROM agent_items WHERE agent='safety' AND status='open'"
    )) as unknown as [{ ownerUserId: number | null }[]];
    expect(owner.ownerUserId).toBe(7);
    const rulesSeen = async () => {
      const j = await pat.forJob({ projectId: 1 });
      return [...j.needsYou, ...j.risks].map(i => i.rule);
    };
    expect(await rulesSeen()).toContain("cert_expiring");
    // Someone who can see the job but does not approve time does not see who holds which card.
    state.privs = ["project.view", "project.edit"];
    expect(await rulesSeen()).not.toContain("cert_expiring");

    // It lapses.
    state.today = "2026-12-21";
    await pool.query(
      "INSERT INTO crew_roster(weekStart,userId,projectId) VALUES('2026-12-21',11,1)"
    );
    await run();
    rows = await found("safety", "cert_expiring");
    expect(rows[0]).toMatchObject({
      severity: "high",
      title: "Alex: 1 certification has expired",
      // The day a decision was needed by stands from when it was first set.
      needBy: "2026-12-20",
    });
  });

  it("reads the new thresholds and honors switches and mutes like every other rule", async () => {
    await task(200, 1, "Sequence 1", "2026-12-17", "2026-12-20", {
      kind: "sequence",
    });
    await run();
    expect(await found("schedule", "unassigned")).toHaveLength(1);
    // Eight days out is outside a 3-day window.
    state.settings.set(THRESHOLDS_SETTING, { UNASSIGNED_WINDOW_DAYS: 3 });
    await run();
    expect(await found("schedule", "unassigned")).toEqual([]);
    state.settings.clear();
    await pat.muteJob({
      projectId: 1,
      agent: "schedule",
      rule: "unassigned",
      until: null,
    });
    await run();
    expect(await found("schedule", "unassigned")).toEqual([]);
  });
});
