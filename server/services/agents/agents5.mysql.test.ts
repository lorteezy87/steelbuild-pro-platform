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
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
/** Admin 1 sees everything; Pat (7) is PM on jobs 1 and 3; Alex (11) sees no job. */
function securityFor(user: { id: number; role?: string }): SecurityData {
  const jobs = user.id === 7 ? [1, 3] : [];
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
          privileges: new Map(
            ["project.view", "project.edit"].map(p => [p, "grant"])
          ),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [],
    pmProjectIds: new Set(jobs),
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
import { REMIND_ADMIN_DAYS, REMIND_OPEN } from "./remind";
import { THRESHOLDS_SETTING } from "./settings";

const url = process.env.POSTING_TEST_MYSQL;

(url ? describe : describe.skip)(
  "agent rule settings against real MySQL",
  () => {
    const name = `keystone_agents5_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const as = (id: number, role = "user") =>
      agentsRouter.createCaller({
        user: {
          id,
          name: `User ${id}`,
          isActive: true,
          accessType: "full",
          role,
        },
      } as any);
    const boss = as(1, "admin");
    const pat = as(7);
    /** Open findings as `job:agent:rule`, sorted. */
    const open = async () =>
      (
        (
          await pool.query(
            "SELECT projectId, agent, rule FROM agent_items WHERE status IN ('open','failed')"
          )
        )[0] as { projectId: number; agent: string; rule: string }[]
      )
        .map(r => `${r.projectId}:${r.agent}:${r.rule}`)
        .sort();
    const changes = async () =>
      (
        (
          await pool.query(
            "SELECT kind, subject, `before`, `after`, userId FROM agent_rule_changes ORDER BY id"
          )
        )[0] as any[]
      ).map(c => ({ ...c }));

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
      state.today = "2026-12-09";
      state.settings.clear();
      await pool.query("SET FOREIGN_KEY_CHECKS=0");
      for (const table of [
        "agent_events",
        "agent_items",
        "agent_job_mutes",
        "agent_rule_changes",
        "agent_rule_settings",
        "task_assignments",
        "tasks",
        "time_entries",
        "users",
        "projects",
      ])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query("SET FOREIGN_KEY_CHECKS=1");
      await pool.query(
        `INSERT INTO users(id,openId,name,isActive,role) VALUES
        (1,'u1','Avery Admin',1,'admin'),(7,'u7','Pat Manager',1,'user'),(11,'u11','Alex',1,'user')`
      );
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId) VALUES
        (1,1,'25-101','Riverside','active',7),(3,1,'25-103','Lakeside','active',7)`
      );
      // One task a week past finish on each job, and time Alex saved eight days ago on job 1.
      await pool.query(
        `INSERT INTO tasks(id,projectId,name,status,finishDate,startDate,percentComplete,isCritical,kind) VALUES
        (100,1,'Set columns grid A','in_progress','2026-12-01','2026-11-24',40,0,'task'),
        (300,3,'Deck level 2','in_progress','2026-12-02','2026-11-25',40,0,'task')`
      );
      await pool.query(
        "INSERT INTO time_entries(userId,projectId,entryDate,hours,state) VALUES(11,1,'2026-12-01',8,'saved')"
      );
    });

    it("changes nothing until something is set", async () => {
      await runAgents({ force: true });
      expect(await open()).toEqual([
        "1:crew:unsubmitted",
        "1:schedule:overdue",
        "3:schedule:overdue",
      ]);
      const s = await boss.settings();
      expect(s.agents.flatMap(a => a.rules).every(r => r.enabled)).toBe(true);
      expect(s.thresholds.every(t => t.value === t.def)).toBe(true);
      expect(s.reminders).toMatchObject({ open: true, adminDays: 0 });
      expect(s.changes).toEqual([]);
    });

    it("stops raising a rule that is switched off, and clears its open cards", async () => {
      await runAgents({ force: true });
      await boss.setRule({
        agent: "schedule",
        rule: "overdue",
        enabled: false,
      });
      await runAgents({ force: true });
      expect(await open()).toEqual(["1:crew:unsubmitted"]);
      const cleared = (
        (
          await pool.query(
            "SELECT status FROM agent_items WHERE agent='schedule' AND rule='overdue'"
          )
        )[0] as { status: string }[]
      ).map(r => r.status);
      expect(cleared).toEqual(["resolved", "resolved"]);

      await boss.setRule({ agent: "schedule", rule: "overdue", enabled: true });
      // Switching to the value it already has records nothing.
      await boss.setRule({ agent: "schedule", rule: "overdue", enabled: true });
      await runAgents({ force: true });
      expect(await open()).toHaveLength(3);
      expect(await changes()).toEqual([
        expect.objectContaining({
          kind: "rule",
          subject: "schedule:overdue",
          before: true,
          after: false,
          userId: 1,
        }),
        expect.objectContaining({ before: false, after: true }),
      ]);
      await expect(
        boss.setRule({ agent: "schedule", rule: "made_up", enabled: false })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("uses a changed threshold on the next run and stores only what differs from the defaults", async () => {
      await runAgents({ force: true });
      // Alex's time is eight days old: flagged at the default 3 days, not at 14.
      await boss.setThresholds({
        values: [{ key: "UNSUBMITTED_DAYS", value: 14 }],
      });
      expect(state.settings.get(THRESHOLDS_SETTING)).toEqual({
        UNSUBMITTED_DAYS: 14,
      });
      await runAgents({ force: true });
      expect(await open()).toEqual([
        "1:schedule:overdue",
        "3:schedule:overdue",
      ]);
      // Back to the default: nothing is stored, and it is flagged again.
      await boss.setThresholds({
        values: [{ key: "UNSUBMITTED_DAYS", value: null }],
      });
      expect(state.settings.get(THRESHOLDS_SETTING)).toEqual({});
      await runAgents({ force: true });
      expect(await open()).toContain("1:crew:unsubmitted");
      expect((await changes()).map(c => [c.before, c.after])).toEqual([
        [3, 14],
        [14, 3],
      ]);
    });

    it("refuses thresholds out of range or out of order, and saves none of the group", async () => {
      await expect(
        boss.setThresholds({
          values: [
            { key: "APPROVAL_DAYS", value: 12 },
            { key: "IN_TRANSIT_DAYS", value: 99 },
          ],
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        boss.setThresholds({
          values: [{ key: "PAY_APP_DUE_DAY", value: 10 }],
        })
      ).rejects.toThrow(/cannot be due before/);
      expect(state.settings.has(THRESHOLDS_SETTING)).toBe(false);
      // Both days moved together are judged as the pair.
      await boss.setThresholds({
        values: [
          { key: "PAY_APP_FROM_DAY", value: 5 },
          { key: "PAY_APP_DUE_DAY", value: 10 },
        ],
      });
      expect(state.settings.get(THRESHOLDS_SETTING)).toEqual({
        PAY_APP_FROM_DAY: 5,
        PAY_APP_DUE_DAY: 10,
      });
      expect(await changes()).toHaveLength(2);
    });

    it("mutes an agent on one job only, lists it, and lifts it on its day", async () => {
      await runAgents({ force: true });
      const m = await pat.muteJob({
        projectId: 1,
        agent: "schedule",
        rule: null,
        until: "2026-12-10",
      });
      await runAgents({ force: true });
      expect(await open()).toEqual([
        "1:crew:unsubmitted",
        "3:schedule:overdue",
      ]);
      const job = await pat.forJob({ projectId: 1 });
      expect(job.canMute).toBe(true);
      expect(job.mutes).toEqual([
        {
          id: m.id,
          agent: "schedule",
          agentName: "Schedule",
          rule: null,
          ruleLabel: null,
          until: "2026-12-10",
        },
      ]);
      expect((await pat.forJob({ projectId: 3 })).mutes).toEqual([]);

      // The day after it ends, the job is checked again.
      state.today = "2026-12-11";
      await runAgents({ force: true });
      expect(await open()).toContain("1:schedule:overdue");
      expect((await pat.forJob({ projectId: 1 })).mutes).toEqual([]);
    });

    it("mutes one rule, replaces a second mute of the same thing, and unmutes", async () => {
      await runAgents({ force: true });
      await pat.muteJob({
        projectId: 1,
        agent: "crew",
        rule: "unsubmitted",
        until: "2026-12-10",
      });
      const second = await pat.muteJob({
        projectId: 1,
        agent: "crew",
        rule: "unsubmitted",
        until: null,
      });
      expect((await pat.forJob({ projectId: 1 })).mutes).toEqual([
        expect.objectContaining({
          id: second.id,
          rule: "unsubmitted",
          ruleLabel: "Time saved, not submitted",
          until: null,
        }),
      ]);
      await runAgents({ force: true });
      expect(await open()).toEqual([
        "1:schedule:overdue",
        "3:schedule:overdue",
      ]);
      await pat.unmuteJob({ id: second.id });
      await runAgents({ force: true });
      expect(await open()).toHaveLength(3);
      expect((await changes()).map(c => [c.kind, c.subject])).toEqual([
        ["mute", "25-101: Crew & manpower, Time saved, not submitted"],
        ["mute", "25-101: Crew & manpower, Time saved, not submitted"],
        ["mute", "25-101: Crew & manpower, Time saved, not submitted"],
      ]);
    });

    it("refuses a mute that cannot mean anything", async () => {
      await expect(
        pat.muteJob({
          projectId: 1,
          agent: "crew",
          rule: "made_up",
          until: null,
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        pat.muteJob({
          projectId: 1,
          agent: "crew",
          rule: null,
          until: "2026-12-08",
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await boss.setRule({ agent: "crew", rule: "short", enabled: false });
      await expect(
        pat.muteJob({ projectId: 1, agent: "crew", rule: "short", until: null })
      ).rejects.toThrow(/switched off for the whole company/);
    });

    it("keeps settings to administrators and mutes to people who can edit the job", async () => {
      await expect(pat.settings()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        pat.setRule({ agent: "crew", rule: "short", enabled: false })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        pat.setThresholds({ values: [{ key: "APPROVAL_DAYS", value: 12 }] })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(pat.setReminders({ open: false })).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      const alex = as(11);
      await expect(
        alex.muteJob({ projectId: 1, agent: "crew", rule: null, until: null })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      const m = await pat.muteJob({
        projectId: 1,
        agent: "crew",
        rule: null,
        until: null,
      });
      await expect(alex.unmuteJob({ id: m.id })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect((await pat.forJob({ projectId: 1 })).mutes).toHaveLength(1);
    });

    it("saves the reminder settings and records each change once", async () => {
      await boss.setReminders({ open: false, adminDays: 3 });
      await boss.setReminders({ open: false, adminDays: 3 });
      expect(state.settings.get(REMIND_OPEN)).toBe(false);
      expect(state.settings.get(REMIND_ADMIN_DAYS)).toBe(3);
      const s = await boss.settings();
      expect(s.reminders).toMatchObject({ open: false, adminDays: 3 });
      expect(s.changes.map(c => c.what).sort()).toEqual([
        "Reminders about proposals waiting on a decision",
        "Repeat reminders to administrators",
      ]);
      expect(s.changes[0].userName).toBe("Avery Admin");
      await expect(boss.setReminders({ adminDays: 99 })).rejects.toBeTruthy();
    });
  }
);
