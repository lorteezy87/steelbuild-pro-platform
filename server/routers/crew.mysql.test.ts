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
  security: null as any,
  settings: new Map<string, unknown>(),
  recomputed: [] as number[],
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
vi.mock("../services/events", () => ({
  emit: vi.fn(async () => {}),
  notify: vi.fn(async () => {}),
}));
vi.mock("../services/recompute", () => ({
  recomputeProject: async (id: number) => void state.recomputed.push(id),
}));
import { crewRouter } from "./crew";
import { timeRouter } from "./time";
import { expensesRouter } from "./expenses";

const url = process.env.POSTING_TEST_MYSQL;
const WEEK = "2026-11-30";
const DAYS = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.parse(WEEK) + i * 864e5).toISOString().slice(0, 10)
);
const week = (...values: number[]) => DAYS.map((_, i) => values[i] ?? 0);

/** A manager who is PM of the given jobs; the PM role grants what a real PM role grants here. */
function manager(
  userId: number,
  jobs: number[],
  all = [1, 2, 3]
): SecurityData {
  return {
    userId,
    isAdmin: false,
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
            ["time.approve", "grant"],
          ]),
        },
      ],
      [
        51,
        {
          id: 51,
          key: "viewer",
          privileges: new Map([["project.view", "grant"]]),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [{ roleId: 51, scopeType: "global", scopeId: null }],
    pmProjectIds: new Set(jobs),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map(all.map(id => [id, 1])),
    autoRoleIds: { pm: 50, assignee: null },
  };
}

(url ? describe : describe.skip)("crew hours against real MySQL", () => {
  const name = `keystone_crew_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const as = (id: number, userName: string) =>
    crewRouter.createCaller({
      user: {
        id,
        name: userName,
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
  const pm = as(7, "Pat Manager");
  const rows = async (sql: string, params: unknown[] = []) =>
    (await pool.query(sql, params))[0] as any[];
  const load = () => pm.week({ weekStart: WEEK });
  const save = async (
    lines: { userId: number; projectId: number; st: number[]; ot?: number[] }[],
    fingerprint?: string
  ) =>
    pm.saveWeek({
      weekStart: WEEK,
      fingerprint: fingerprint ?? (await load()).fingerprint,
      lines: lines.map(l => ({ ...l, ot: l.ot ?? week() })),
    });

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
    state.security = manager(7, [1, 2]);
    state.settings.clear();
    state.recomputed = [];
    await pool.query("SET FOREIGN_KEY_CHECKS=0");
    for (const table of [
      "crew_roster",
      "time_entry_history",
      "time_entries",
      "users",
      "job_roles",
      "time_codes",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query("SET FOREIGN_KEY_CHECKS=1");
    await pool.query(
      "INSERT INTO job_roles(id,name,costRate,billRate) VALUES(1,'Journeyman Ironworker',50,80),(2,'Apprentice Ironworker',0,0)"
    );
    await pool.query(
      "INSERT INTO time_codes(id,name,billable,multiplier) VALUES(1,'Regular',1,1),(2,'Overtime',1,1.5)"
    );
    await pool.query(
      `INSERT INTO users(id,openId,name,jobRoleId,costRate,isActive) VALUES
        (7,'u7','Pat Manager',NULL,60,1),
        (11,'u11','Alex Connector',1,NULL,1),
        (12,'u12','Blake Welder',1,40,1),
        (13,'u13','Casey Apprentice',2,NULL,1),
        (14,'u14','Drew Retired',1,NULL,0)`
    );
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'25-101','Riverside',  'active'),(2,1,'25-102','Hilltop','active'),(3,1,'25-103','Not mine','active')"
    );
  });

  it("stores regular and overtime as approved crew entries, priced by rate and code", async () => {
    const result = await save([
      { userId: 11, projectId: 1, st: week(8, 8), ot: week(2) },
      { userId: 12, projectId: 2, st: week(0, 6.5) },
    ]);
    expect(result).toMatchObject({ created: 4, updated: 0, removed: 0 });
    const stored = await rows(
      "SELECT userId,projectId,DATE_FORMAT(entryDate,'%Y-%m-%d') d,timeCodeId,hours,state,source,approvedBy,costAmount,billAmount FROM time_entries ORDER BY userId,entryDate,timeCodeId"
    );
    expect(stored).toEqual([
      // Role rate 50: 8 h regular; 2 h overtime at 1.5.
      {
        userId: 11,
        projectId: 1,
        d: DAYS[0],
        timeCodeId: 1,
        hours: 8,
        state: "approved",
        source: "crew",
        approvedBy: 7,
        costAmount: 400,
        billAmount: 640,
      },
      {
        userId: 11,
        projectId: 1,
        d: DAYS[0],
        timeCodeId: 2,
        hours: 2,
        state: "approved",
        source: "crew",
        approvedBy: 7,
        costAmount: 150,
        billAmount: 240,
      },
      {
        userId: 11,
        projectId: 1,
        d: DAYS[1],
        timeCodeId: 1,
        hours: 8,
        state: "approved",
        source: "crew",
        approvedBy: 7,
        costAmount: 400,
        billAmount: 640,
      },
      // Person rate 40 wins over the role's 50.
      {
        userId: 12,
        projectId: 2,
        d: DAYS[1],
        timeCodeId: 1,
        hours: 6.5,
        state: "approved",
        source: "crew",
        approvedBy: 7,
        costAmount: 260,
        billAmount: 520,
      },
    ]);
    expect([...state.recomputed].sort()).toEqual([1, 2]);
  });

  it("gives the week back as it was saved, and saving it again changes nothing", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8, 8), ot: week(2) }]);
    const loaded = await load();
    expect(loaded.entries).toHaveLength(3);
    expect(loaded.entries.every(e => e.editable && e.cost !== null)).toBe(true);
    state.recomputed = [];
    const again = await save([
      { userId: 11, projectId: 1, st: week(8, 8), ot: week(2) },
    ]);
    expect(again).toMatchObject({ created: 0, updated: 0, removed: 0 });
    expect(again.fingerprint).toBe(loaded.fingerprint);
    expect(state.recomputed).toEqual([]);
    expect(await rows("SELECT COUNT(*) n FROM time_entry_history")).toEqual([
      { n: 3 },
    ]);
  });

  it("records every create, change and removal with who, when, before and after", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8, 8), ot: week(2) }]);
    await save([{ userId: 11, projectId: 1, st: week(10), ot: week(2) }]);
    await save([]);
    const history = await rows(
      "SELECT action,source,actorName,workerName,projectLabel,timeCodeName,DATE_FORMAT(entryDate,'%Y-%m-%d') d,hoursBefore,hoursAfter,batchId FROM time_entry_history ORDER BY id"
    );
    expect(
      history.map(h => [
        h.action,
        h.d,
        h.timeCodeName,
        h.hoursBefore,
        h.hoursAfter,
      ])
    ).toEqual([
      ["create", DAYS[0], "Regular", null, 8],
      ["create", DAYS[0], "Overtime", null, 2],
      ["create", DAYS[1], "Regular", null, 8],
      ["update", DAYS[0], "Regular", 8, 10],
      ["delete", DAYS[1], "Regular", 8, null],
      ["delete", DAYS[0], "Regular", 10, null],
      ["delete", DAYS[0], "Overtime", 2, null],
    ]);
    expect(history[0]).toMatchObject({
      source: "crew",
      actorName: "Pat Manager",
      workerName: "Alex Connector",
      projectLabel: "25-101 Riverside",
    });
    // One batch per save.
    expect(new Set(history.map(h => h.batchId)).size).toBe(3);
    expect(await rows("SELECT COUNT(*) n FROM time_entries")).toEqual([
      { n: 0 },
    ]);
    const page = await pm.history({ limit: 3 });
    expect(page.more).toBe(true);
    expect(page.rows.map(r => r.action)).toEqual([
      "delete",
      "delete",
      "delete",
    ]);
    const older = await pm.history({ limit: 10, cursor: page.rows[2].id });
    expect(older.rows).toHaveLength(4);
    expect(older.more).toBe(false);
    expect((await pm.history({ workerId: 12 })).rows).toEqual([]);
    expect(
      (await pm.history({ from: DAYS[1], to: DAYS[1] })).rows
    ).toHaveLength(2);
  });

  it("keeps the history readable after the entry, the worker's name and the job change", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8) }]);
    await pool.query("UPDATE users SET name='Renamed' WHERE id=11");
    await pool.query("UPDATE projects SET name='Renamed job' WHERE id=1");
    await save([]);
    const history = (await pm.history({})).rows;
    expect(history[1]).toMatchObject({
      workerName: "Alex Connector",
      projectLabel: "25-101 Riverside",
    });
    expect(history[0]).toMatchObject({
      workerName: "Renamed",
      projectLabel: "25-101 Renamed job",
    });
  });

  it("refuses a job the manager does not manage, and does not show its hours", async () => {
    await expect(
      save([{ userId: 11, projectId: 3, st: week(8) }])
    ).rejects.toThrow(/may not enter crew hours on one of these jobs/);
    await pool.query(
      `INSERT INTO time_entries(userId,projectId,timeCodeId,entryDate,hours,state,source) VALUES(11,3,1,'${DAYS[0]}',9,'approved','crew')`
    );
    const loaded = await load();
    expect(loaded.projects.map(p => p.id)).toEqual([1, 2]);
    expect(loaded.entries).toEqual([]);
    // Only the total is passed on, for the 24-hour check.
    expect(loaded.elsewhere).toEqual([{ userId: 11, day: DAYS[0], hours: 9 }]);
    await expect(pm.history({ projectId: 3 })).rejects.toThrow(/may not view/);
  });

  it("leaves another manager's job alone when saving", async () => {
    await pool.query(
      `INSERT INTO time_entries(userId,projectId,timeCodeId,entryDate,hours,state,source) VALUES(11,3,1,'${DAYS[0]}',9,'approved','crew')`
    );
    await save([{ userId: 11, projectId: 1, st: week(8) }]);
    await save([]);
    expect(await rows("SELECT projectId,hours FROM time_entries")).toEqual([
      { projectId: 3, hours: 9 },
    ]);
  });

  it("refuses anyone who manages no job", async () => {
    state.security = manager(7, []);
    await expect(load()).rejects.toThrow(
      /project manager or someone who may approve time/
    );
    await expect(save([], "0-x")).rejects.toThrow(/may not enter crew hours/);
    await expect(pm.history({})).rejects.toThrow(/may not view/);
    state.security = { ...manager(7, [1]), accessType: "timesheet" };
    await expect(load()).rejects.toThrow(/project manager/);
  });

  it("will not put a worker over 24 hours in a day, counting other jobs and daily reports", async () => {
    await pool.query(
      `INSERT INTO time_entries(userId,projectId,timeCodeId,entryDate,hours,state,source) VALUES
        (11,3,1,'${DAYS[0]}',10,'approved','daily_report'),
        (11,1,1,'${DAYS[0]}',6,'saved','timesheet')`
    );
    await expect(
      save([{ userId: 11, projectId: 2, st: week(8.25) }])
    ).rejects.toThrow(/Alex Connector would have 24.25 hours on 2026-11-30/);
    expect(
      (await save([{ userId: 11, projectId: 2, st: week(8) }])).created
    ).toBe(1);
    await expect(
      save([
        { userId: 12, projectId: 1, st: week(16) },
        { userId: 12, projectId: 2, st: week(8), ot: week(0.25) },
      ])
    ).rejects.toThrow(/Blake Welder would have 24.25 hours/);
  });

  it("shows hours from daily reports and timesheets read-only and never changes them", async () => {
    await pool.query(
      `INSERT INTO time_entries(id,userId,projectId,timeCodeId,entryDate,hours,state,source) VALUES
        (900,11,1,1,'${DAYS[0]}',8,'approved','daily_report'),
        (901,12,1,1,'${DAYS[1]}',4,'saved','timesheet')`
    );
    const loaded = await load();
    expect(loaded.entries.map(e => [e.id, e.source, e.editable])).toEqual([
      [900, "daily_report", false],
      [901, "timesheet", false],
    ]);
    await save([{ userId: 11, projectId: 1, st: week(0, 8) }]);
    await save([]);
    expect(await rows("SELECT id,hours FROM time_entries ORDER BY id")).toEqual(
      [
        { id: 900, hours: 8 },
        { id: 901, hours: 4 },
      ]
    );
  });

  it("refuses a save made from a week someone else has changed since", async () => {
    const stale = (await load()).fingerprint;
    await save([{ userId: 11, projectId: 1, st: week(8) }]);
    await expect(
      save([{ userId: 12, projectId: 1, st: week(8) }], stale)
    ).rejects.toThrow(/changed by someone else/);
    expect(await rows("SELECT userId FROM time_entries")).toEqual([
      { userId: 11 },
    ]);
    expect(await rows("SELECT COUNT(*) n FROM time_entry_history")).toEqual([
      { n: 1 },
    ]);
  });

  it("holds hours in a locked payroll period, and still saves the open days around them", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8, 8, 8) }]);
    state.settings.set("org", { timeLockedThrough: DAYS[1] });
    const loaded = await load();
    expect(loaded.entries.map(e => e.editable)).toEqual([false, false, true]);
    await expect(
      save([{ userId: 11, projectId: 1, st: week(9, 8, 8) }])
    ).rejects.toThrow(
      /Time is locked through 2026-12-01. Hours on 2026-11-30 cannot be changed/
    );
    await expect(
      save([{ userId: 11, projectId: 1, st: week(0, 8, 8) }])
    ).rejects.toThrow(/cannot be removed/);
    await expect(
      save([
        { userId: 12, projectId: 1, st: week(8) },
        { userId: 11, projectId: 1, st: week(8, 8, 8) },
      ])
    ).rejects.toThrow(/Time is locked through/);
    const result = await save([
      { userId: 11, projectId: 1, st: week(8, 8, 6, 4) },
    ]);
    expect(result).toMatchObject({ created: 1, updated: 1, removed: 0 });
  });

  it("holds invoiced hours", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8, 8) }]);
    await pool.query(
      `UPDATE time_entries SET state='invoiced' WHERE entryDate='${DAYS[0]}'`
    );
    await expect(
      save([{ userId: 11, projectId: 1, st: week(7, 8) }])
    ).rejects.toThrow(/already invoiced and cannot be changed/);
    expect(
      (await save([{ userId: 11, projectId: 1, st: week(8, 5) }])).updated
    ).toBe(1);
  });

  it("will not take hours at $0: a worker needs a cost rate", async () => {
    await expect(
      save([{ userId: 13, projectId: 1, st: week(8) }])
    ).rejects.toThrow(/No cost rate for Casey Apprentice/);
    expect(await rows("SELECT COUNT(*) n FROM time_entries")).toEqual([
      { n: 0 },
    ]);
  });

  it("will not add hours for someone no longer active, or on a job that is not active", async () => {
    await expect(
      save([{ userId: 14, projectId: 1, st: week(8) }])
    ).rejects.toThrow(/no longer active in the register/);
    await expect(
      save([{ userId: 999, projectId: 1, st: week(8) }])
    ).rejects.toThrow(/no longer in the register/);
    await save([{ userId: 11, projectId: 2, st: week(8) }]);
    await pool.query("UPDATE projects SET state='closed' WHERE id=2");
    // Existing hours on a closed job can still be corrected, and the job stays on the screen.
    expect(
      (await save([{ userId: 11, projectId: 2, st: week(6) }])).updated
    ).toBe(1);
    expect((await load()).projects.find(p => p.id === 2)).toMatchObject({
      open: false,
    });
    await expect(
      save([{ userId: 11, projectId: 2, st: week(6, 8) }])
    ).rejects.toThrow(/Hilltop is not an active job/);
  });

  it("refuses a worker listed twice on one job, and odd hour values", async () => {
    await expect(
      save([
        { userId: 11, projectId: 1, st: week(4) },
        { userId: 11, projectId: 1, st: week(4) },
      ])
    ).rejects.toThrow(/listed twice/);
    await expect(
      save([{ userId: 11, projectId: 1, st: week(8.1) }])
    ).rejects.toThrow(/quarter hour/);
    await expect(
      save([{ userId: 11, projectId: 1, st: week(25) }])
    ).rejects.toThrow();
  });

  it("asks for an Overtime code before taking overtime", async () => {
    await pool.query("DELETE FROM time_codes WHERE id=2");
    expect((await load()).codes).toMatchObject({
      regularId: 1,
      overtimeId: null,
    });
    await expect(
      save([{ userId: 11, projectId: 1, st: week(8), ot: week(1) }])
    ).rejects.toThrow(/Overtime needs a time code named "Overtime"/);
    expect(
      (await save([{ userId: 11, projectId: 1, st: week(8) }])).created
    ).toBe(1);
  });

  it("keeps a worker assigned to a job for the week before any hours are typed", async () => {
    const result = await save([
      { userId: 11, projectId: 1, st: week() },
      { userId: 12, projectId: 1, st: week(8) },
    ]);
    expect(result).toMatchObject({ created: 1, assignments: 2 });
    const loaded = await load();
    expect(loaded.roster).toEqual([
      { userId: 11, projectId: 1 },
      { userId: 12, projectId: 1 },
    ]);
    expect(loaded.projects.map(p => p.id)).toEqual([1, 2]);
    // The same save again changes nothing.
    expect(
      await save([
        { userId: 11, projectId: 1, st: week() },
        { userId: 12, projectId: 1, st: week(8) },
      ])
    ).toMatchObject({ created: 0, updated: 0, removed: 0, assignments: 0 });
    // Another week is its own list.
    expect((await pm.week({ weekStart: "2026-12-07" })).roster).toEqual([]);
  });

  it("takes a worker off a job when their line is removed, hours and all", async () => {
    await save([
      { userId: 11, projectId: 1, st: week(8) },
      { userId: 12, projectId: 1, st: week() },
    ]);
    const result = await save([{ userId: 12, projectId: 1, st: week() }]);
    expect(result).toMatchObject({ removed: 1, assignments: 1 });
    expect((await load()).roster).toEqual([{ userId: 12, projectId: 1 }]);
    expect(await rows("SELECT COUNT(*) n FROM time_entries")).toEqual([
      { n: 0 },
    ]);
  });

  it("leaves another manager's assignments alone, and keeps an inactive job's row on screen", async () => {
    await pool.query(
      `INSERT INTO crew_roster(weekStart,userId,projectId) VALUES('${DAYS[0]}',11,3)`
    );
    await save([{ userId: 11, projectId: 2, st: week() }]);
    await save([]);
    expect(await rows("SELECT projectId FROM crew_roster")).toEqual([
      { projectId: 3 },
    ]);
    await save([{ userId: 11, projectId: 2, st: week() }]);
    await pool.query("UPDATE projects SET state='closed' WHERE id=2");
    expect((await load()).projects.find(p => p.id === 2)).toMatchObject({
      open: false,
    });
  });

  it("hides cost from a manager without financial rights", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8) }]);
    const limited = manager(7, [1, 2]);
    limited.roles.get(50)!.privileges.delete("project.financials");
    state.security = limited;
    expect((await load()).entries[0].cost).toBeNull();
  });

  it("a worker's own timesheet shows crew hours read-only and records its own changes", async () => {
    await save([{ userId: 11, projectId: 1, st: week(8) }]);
    state.security = { ...manager(11, []), assigneeProjectIds: new Set([1]) };
    const mine = timeRouter.createCaller({
      user: {
        id: 11,
        name: "Alex Connector",
        isActive: true,
        accessType: "full",
        role: "user",
        calendarId: null,
      },
    } as any);
    await mine.saveWeek({
      weekStart: WEEK,
      rows: [{ projectId: 1, timeCodeId: 1, hours: week(0, 4) }],
    });
    await mine.saveWeek({
      weekStart: WEEK,
      rows: [{ projectId: 1, timeCodeId: 1, hours: week(0, 5) }],
    });
    expect(
      await rows("SELECT source,hours FROM time_entries ORDER BY id")
    ).toEqual([
      { source: "crew", hours: 8 },
      { source: "timesheet", hours: 5 },
    ]);
    const history = await rows(
      "SELECT source,action,actorName,hoursBefore,hoursAfter FROM time_entry_history WHERE source='timesheet' ORDER BY id"
    );
    expect(history).toEqual([
      {
        source: "timesheet",
        action: "create",
        actorName: "Alex Connector",
        hoursBefore: null,
        hoursAfter: 4,
      },
      {
        source: "timesheet",
        action: "update",
        actorName: "Alex Connector",
        hoursBefore: 4,
        hoursAfter: 5,
      },
    ]);
  });

  it("refuses approving a timesheet entry that changed after the approval list loaded", async () => {
    await pool.query(
      `INSERT INTO time_entries(id,userId,projectId,entryDate,hours,state,source,timeCodeId)
       VALUES(900,11,1,?,8,'submitted','timesheet',1)`,
      [DAYS[0]]
    );
    const approver = timeRouter.createCaller({
      user: {
        id: 7,
        name: "Pat Manager",
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
    const listed = await approver.approvals({ state: "submitted" });
    const shown = listed.find(e => e.id === 900)!;
    expect(shown.stamp).toBeTruthy();
    // Returned, corrected to 10 hours and resubmitted while the approver still had the old list open.
    await pool.query("UPDATE time_entries SET hours = 10 WHERE id = 900");
    await expect(
      approver.decide({
        ids: [900],
        action: "approve",
        seen: [{ id: 900, stamp: shown.stamp }],
      })
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: expect.stringMatching(/changed after the list loaded/),
    });
    expect(
      (await rows("SELECT state FROM time_entries WHERE id=900"))[0].state
    ).toBe("submitted");
    const fresh = (await approver.approvals({ state: "submitted" })).find(
      e => e.id === 900
    )!;
    expect(fresh.stamp).not.toBe(shown.stamp);
    await expect(
      approver.decide({
        ids: [900],
        action: "approve",
        seen: [{ id: 900, stamp: fresh.stamp }],
      })
    ).resolves.toMatchObject({ approved: 1 });
    // An entry not in what the approver was shown is never decided.
    await pool.query(
      `INSERT INTO time_entries(id,userId,projectId,entryDate,hours,state,source,timeCodeId)
       VALUES(901,11,1,?,4,'submitted','timesheet',1)`,
      [DAYS[1]]
    );
    await expect(
      approver.decide({ ids: [901], action: "approve", seen: [] })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses approving an expense that changed after the approval list loaded", async () => {
    state.security.roles.get(50)!.privileges.set("expense.approve", "grant");
    await pool.query("DELETE FROM expenses");
    await pool.query(
      `INSERT INTO expenses(id,projectId,userId,expenseDate,description,amount,state)
       VALUES(700,1,11,?,'Fuel',120,'submitted')`,
      [DAYS[0]]
    );
    const approver = expensesRouter.createCaller({
      user: {
        id: 7,
        name: "Pat Manager",
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
    const shown = (await approver.approvals()).find(r => r.e.id === 700)!;
    await pool.query("UPDATE expenses SET amount = 1200 WHERE id = 700");
    await expect(
      approver.decide({
        ids: [700],
        action: "approve",
        seen: [{ id: 700, stamp: shown.stamp }],
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      approver.decide({ ids: [700], action: "approve" })
    ).rejects.toThrow(/Reload the list/);
    expect(
      (await rows("SELECT state FROM expenses WHERE id=700"))[0].state
    ).toBe("submitted");
    const fresh = (await approver.approvals()).find(r => r.e.id === 700)!;
    await expect(
      approver.decide({
        ids: [700],
        action: "approve",
        seen: [{ id: 700, stamp: fresh.stamp }],
      })
    ).resolves.toEqual({ count: 1 });
  });
});
