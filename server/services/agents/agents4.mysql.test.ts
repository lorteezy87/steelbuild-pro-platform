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
import type { AgentFinding } from "../../../shared/agents";

const state = vi.hoisted(() => ({
  d: null as any,
  today: "2026-12-09",
  settings: new Map<string, unknown>(),
  sent: [] as { userIds: number[]; title: string; kind: string }[],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
/** Admin 1 sees everything; Pat (7) and Blake (12) are PMs on job 1; Alex (11) sees no job. */
function securityFor(user: { id: number; role?: string }): SecurityData {
  const jobs = user.id === 7 || user.id === 12 ? [1] : [];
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
    projectWorkspace: new Map([1, 2].map(id => [id, 1])),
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
import { agentsRouter } from "../../routers/agents";
import { markIgnored, storeFindings } from "./index";
import {
  MAX_REMINDERS_PER_PERSON,
  REMIND_ADMIN_DAYS,
  REMIND_OPEN,
  remindOpen,
} from "./remind";
import { ruleStats } from "./stats";

const url = process.env.POSTING_TEST_MYSQL;

const notify = (label = "Remind 1 person") => ({
  type: "notify" as const,
  userIds: [11],
  title: "Submit your time",
  body: "8 h saved, not submitted.",
  link: "/timesheet",
  label,
});
/** A proposal on job 1 as the crew agent would raise it. */
const finding = (over: Partial<AgentFinding> = {}): AgentFinding => ({
  rule: "unsubmitted",
  subject: "u11",
  projectId: 1,
  severity: "medium",
  title: "Alex: 8 h saved, not submitted",
  why: "Alex saved 8 hours on Dec 7 and has not submitted them.",
  needBy: "2026-12-11",
  action: notify(),
  ...over,
});

(url ? describe : describe.skip)(
  "agent card controls against real MySQL",
  () => {
    const name = `keystone_agents4_test_${Date.now()}`;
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
    const pat = as(7);
    const blake = as(12);
    const item = async (id: number) =>
      (
        (
          await pool.query("SELECT * FROM agent_items WHERE id=?", [id])
        )[0] as any[]
      )[0];
    const events = async (id: number) =>
      (
        (
          await pool.query(
            "SELECT event, reason, userId FROM agent_events WHERE itemId=? ORDER BY id",
            [id]
          )
        )[0] as {
          event: string;
          reason: string | null;
          userId: number | null;
        }[]
      ).map(e => ({ ...e }));
    /** Raises the finding and returns its row id. */
    const raise = async (over: Partial<AgentFinding> = {}) => {
      const r = await storeFindings(state.d, "crew", [finding(over)]);
      return r.raisedIds[0];
    };
    /** Moves a row's first-seen time back, so it is no longer "just raised". */
    const age = (id: number, hours = 48) =>
      pool.query(
        "UPDATE agent_items SET firstSeenAt = DATE_SUB(NOW(), INTERVAL ? HOUR) WHERE id=?",
        [hours, id]
      );

    beforeAll(async () => {
      admin = mysql.createPool(url!);
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
      state.d = drizzle(pool);
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort((a, b) => a - b))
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
      state.sent = [];
      await pool.query("SET FOREIGN_KEY_CHECKS=0");
      for (const table of ["agent_events", "agent_items", "users", "projects"])
        await pool.query(`DELETE FROM ${table}`);
      await pool.query("SET FOREIGN_KEY_CHECKS=1");
      await pool.query(
        `INSERT INTO users(id,openId,name,isActive,role) VALUES
        (1,'u1','Avery Admin',1,'admin'),(7,'u7','Pat Manager',1,'user'),
        (11,'u11','Alex',1,'user'),(12,'u12','Blake',1,'user'),(13,'u13','Gone',0,'user')`
      );
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId) VALUES
        (1,1,'25-101','Riverside','active',7)`
      );
    });

    it("hides a snoozed card until its day", async () => {
      const id = await raise();
      expect((await pat.home()).needsYou.map(i => i.id)).toEqual([id]);

      await pat.snooze({ id, until: "2026-12-10" });
      let h = await pat.home();
      expect(h.needsYou).toEqual([]);
      expect(h.snoozed.map(i => i.id)).toEqual([id]);
      // A snoozed card still counts against the job.
      expect(h.health).toMatchObject({ active: 1, watch: 1, healthy: 0 });
      expect((await pat.forJob({ projectId: 1 })).snoozed).toHaveLength(1);

      state.today = "2026-12-10";
      h = await pat.home();
      expect(h.needsYou.map(i => i.id)).toEqual([id]);
      expect(h.snoozed).toEqual([]);
      expect((await events(id)).map(e => e.event)).toEqual([
        "raised",
        "snoozed",
      ]);
    });

    it("refuses a snooze that is not after today, too long, or past need-by unconfirmed", async () => {
      const id = await raise();
      await expect(
        pat.snooze({ id, until: "2026-12-09" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        pat.snooze({ id, until: "2027-02-01", pastNeedBy: true })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      // Need-by is Dec 11: the 12th is past it.
      await expect(
        pat.snooze({ id, until: "2026-12-12" })
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect((await item(id)).snoozedUntil).toBeNull();
      await pat.snooze({ id, until: "2026-12-12", pastNeedBy: true });
      expect((await pat.home()).snoozed).toHaveLength(1);
      // Wake now.
      await pat.snooze({ id, until: null });
      expect((await pat.home()).needsYou).toHaveLength(1);
    });

    it("keeps a snooze through the next run, and ends it when the finding gets worse", async () => {
      const id = await raise();
      await pat.snooze({ id, until: "2026-12-11" });
      await storeFindings(state.d, "crew", [finding()]);
      expect((await pat.home()).snoozed).toHaveLength(1);
      await storeFindings(state.d, "crew", [finding({ severity: "high" })]);
      const h = await pat.home();
      expect(h.snoozed).toEqual([]);
      expect(h.needsYou[0]).toMatchObject({ id, severity: "high" });
    });

    it("does not count a card snoozed past need-by as ignored", async () => {
      const id = await raise({ needBy: "2026-12-10" });
      await pat.snooze({ id, until: "2026-12-14", pastNeedBy: true });
      expect(await markIgnored(state.d, "2026-12-12")).toBe(0);
      // Its day comes and still nobody answers: now it is ignored.
      expect(await markIgnored(state.d, "2026-12-14")).toBe(1);
    });

    it("hands a card only to someone who can decide it, and tells them", async () => {
      const id = await raise();
      expect(
        (await pat.assignees({ id })).map(p => p.id).sort((a, b) => a - b)
      ).toEqual([1, 7, 12]);
      // Alex sees no job; user 13 is inactive.
      await expect(pat.assign({ id, userId: 11 })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      await expect(pat.assign({ id, userId: 13 })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(state.sent).toEqual([]);

      await pat.assign({ id, userId: 12 });
      expect(state.sent).toEqual([
        {
          userIds: [12],
          title: "Handed to you: Alex: 8 h saved, not submitted",
          kind: "assignment",
        },
      ]);
      // It leaves Pat's queue for Blake's; Pat still sees it as watched and can still decide it.
      const p = await pat.home();
      expect(p.needsYou).toEqual([]);
      expect(p.risks[0]).toMatchObject({
        id,
        assignedUserId: 12,
        assignedName: "Blake",
        assignedToMe: false,
        canDecide: true,
      });
      expect((await blake.home()).needsYou[0]).toMatchObject({
        id,
        assignedToMe: true,
      });

      // The hand-off survives the next run.
      await storeFindings(state.d, "crew", [finding()]);
      expect((await item(id)).assignedUserId).toBe(12);

      await pat.assign({ id, userId: null });
      expect((await pat.home()).needsYou.map(i => i.id)).toEqual([id]);
      expect((await item(id)).assignedBy).toBeNull();
    });

    it("clears snooze, hand-off and reason when a finding clears and comes back", async () => {
      const id = await raise();
      await pat.assign({ id, userId: 12 });
      await pat.snooze({ id, until: "2026-12-10" });
      await storeFindings(state.d, "crew", []);
      expect((await item(id)).status).toBe("resolved");
      await storeFindings(state.d, "crew", [finding()]);
      expect(await item(id)).toMatchObject({
        status: "open",
        snoozedUntil: null,
        assignedUserId: null,
        remindStage: 0,
      });
    });

    it("stores the dismiss reason, counts it, and lets it be undone for a few minutes", async () => {
      const id = await raise();
      await pat.decide({
        id,
        decision: "dismiss",
        reason: "too_tight",
        note: "  Crew submits on Fridays  ",
      });
      expect(await item(id)).toMatchObject({
        status: "dismissed",
        decisionReason: "too_tight",
        decisionNote: "Crew submits on Fridays",
      });
      expect((await events(id)).at(-1)).toMatchObject({
        event: "dismissed",
        reason: "too_tight",
        userId: 7,
      });
      const stat = (await ruleStats(state.d)).find(
        s => s.rule === "unsubmitted"
      )!;
      expect(stat.reasons).toEqual({ too_tight: 1 });
      const decided = (await pat.home()).recent.find(i => i.id === id)!;
      expect(decided).toMatchObject({
        decisionReason: "too_tight",
        canReopen: true,
      });

      await pat.reopen({ id });
      expect(await item(id)).toMatchObject({
        status: "open",
        decision: null,
        decisionReason: null,
        decisionNote: null,
      });
      expect((await pat.home()).needsYou.map(i => i.id)).toEqual([id]);

      // Dismissed again, and the window passes.
      await pat.decide({ id, decision: "dismiss" });
      await pool.query(
        "UPDATE agent_items SET decidedAt = DATE_SUB(NOW(), INTERVAL 11 MINUTE) WHERE id=?",
        [id]
      );
      expect((await pat.home()).recent.find(i => i.id === id)!.canReopen).toBe(
        false
      );
      await expect(pat.reopen({ id })).rejects.toMatchObject({
        code: "CONFLICT",
      });
    });

    it("does not let someone who cannot decide a card snooze, hand off or reopen it", async () => {
      const id = await raise();
      const alex = as(11);
      await expect(
        alex.snooze({ id, until: "2026-12-10" })
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(alex.assign({ id, userId: 12 })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(alex.reopen({ id })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(alex.forJob({ projectId: 1 })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    it("approving once still runs the action once after a snooze and a hand-off", async () => {
      const id = await raise();
      await pat.snooze({ id, until: "2026-12-10" });
      await pat.assign({ id, userId: 12 });
      // The hand-off woke it.
      expect((await item(id)).snoozedUntil).toBeNull();
      state.sent = [];
      const both = await Promise.allSettled([
        pat.decide({ id, decision: "approve" }),
        blake.decide({ id, decision: "approve" }),
      ]);
      expect(both.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(
        state.sent.filter(s => s.title === "Submit your time")
      ).toHaveLength(1);
      await expect(
        pat.snooze({ id, until: "2026-12-10" })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });

    it("reminds once the day before need-by and once when it has passed", async () => {
      const id = await raise({ needBy: "2026-12-10" });
      // Just raised: its owner was told a moment ago.
      expect((await remindOpen(state.d, "2026-12-09")).size).toBe(0);
      expect((await item(id)).remindStage).toBe(0);

      await age(id);
      await remindOpen(state.d, "2026-12-09");
      expect(state.sent).toEqual([
        {
          userIds: [7],
          title: "Decision needed by Dec 10: Alex: 8 h saved, not submitted",
          kind: "approval",
        },
      ]);
      // The same stage is not sent twice.
      await remindOpen(state.d, "2026-12-09");
      await remindOpen(state.d, "2026-12-10");
      expect(state.sent).toHaveLength(1);

      await remindOpen(state.d, "2026-12-11");
      expect(state.sent).toHaveLength(2);
      expect(state.sent[1].title).toMatch(/^Past due since Dec 10/);
      await remindOpen(state.d, "2026-12-12");
      expect(state.sent).toHaveLength(2);
      expect((await item(id)).remindStage).toBe(2);
      expect(
        (await events(id)).filter(e => e.event === "reminded")
      ).toHaveLength(2);
    });

    it("sends the past-due reminder to the person it was handed to and the job's PM", async () => {
      const id = await raise({ needBy: "2026-12-08" });
      await age(id);
      await pat.assign({ id, userId: 12 });
      state.sent = [];
      await remindOpen(state.d, "2026-12-09");
      expect(state.sent.map(s => s.userIds[0]).sort((a, b) => a - b)).toEqual([
        7, 12,
      ]);
    });

    it("leaves snoozed cards, watched risks and switched-off reminders alone", async () => {
      // Raised together: a run that left one out would clear it.
      const [snoozed, risk] = (
        await storeFindings(state.d, "crew", [
          finding({ needBy: "2026-12-10" }),
          finding({ subject: "u12", action: null, needBy: "2026-12-10" }),
        ])
      ).raisedIds;
      await age(snoozed);
      await age(risk);
      await pat.snooze({ id: snoozed, until: "2026-12-10" });
      await remindOpen(state.d, "2026-12-09");
      expect(state.sent).toEqual([]);

      await pat.snooze({ id: snoozed, until: null });
      state.settings.set(REMIND_OPEN, false);
      await remindOpen(state.d, "2026-12-09");
      expect(state.sent).toEqual([]);
    });

    it("caps reminders per person and repeats for administrators only when set", async () => {
      const ids: number[] = [];
      for (let n = 0; n < MAX_REMINDERS_PER_PERSON + 2; n++) {
        const r = await storeFindings(state.d, "crew", [
          ...ids.map((_, i) =>
            finding({ subject: `s${i}`, needBy: "2026-12-08" })
          ),
          finding({ subject: `s${n}`, needBy: "2026-12-08" }),
        ]);
        ids.push(r.raisedIds[0]);
      }
      for (const id of ids) await age(id);
      await remindOpen(state.d, "2026-12-09");
      // Five of their own, then one line for the rest.
      expect(state.sent).toHaveLength(MAX_REMINDERS_PER_PERSON + 1);
      expect(state.sent.at(-1)!.title).toBe(
        "2 more proposals are waiting on a decision"
      );

      // No repeat unless the company sets one.
      state.sent = [];
      const later = new Date(Date.now() + 4 * 86_400_000);
      await remindOpen(state.d, "2026-12-13", later);
      expect(state.sent).toEqual([]);
      state.settings.set(REMIND_ADMIN_DAYS, 3);
      await remindOpen(state.d, "2026-12-13", later);
      expect(new Set(state.sent.flatMap(s => s.userIds))).toEqual(new Set([1]));
    });
  }
);
