import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";
import type { SecurityData } from "../../security/access";

const state = vi.hoisted(() => ({
  d: null as any,
  security: null as any,
  today: "2026-12-09",
  settings: new Map<string, unknown>(),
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
vi.mock("../calendars", () => ({ orgToday: async () => state.today }));
vi.mock("../events", () => ({
  notifyUsers: async (userIds: number[]) => userIds,
}));
vi.mock("../../routers", () => ({ appRouter: { createCaller: () => ({}) } }));
vi.mock("../assistant/drawingReview", () => ({ draftRfis: async () => ({}) }));
import { agentsRouter } from "../../routers/agents";
import { runAgents } from "./index";

const url = process.env.POSTING_TEST_MYSQL;

function person(privs: string[], isAdmin = false): SecurityData {
  return {
    userId: 7,
    isAdmin,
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
    projectWorkspace: new Map([
      [1, 1],
      [2, 1],
    ]),
    autoRoleIds: { pm: 50, assignee: null },
  };
}
const ALL = [
  "project.view",
  "project.edit",
  "project.financials",
  "delivery.edit",
  "log.view",
  "log.create",
  "log.edit",
  "task.progress",
];

(url ? describe : describe.skip)(
  "agent ranking, linked risks, decision log and replay against real MySQL",
  () => {
    const name = `keystone_agents3_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const api = agentsRouter.createCaller({
      user: { id: 7, name: "Pat Manager", isActive: true, role: "admin" },
    } as any);
    const row = async (agent: string, rule: string) =>
      (
        (
          await pool.query(
            "SELECT * FROM agent_items WHERE agent=? AND rule=? AND projectId=1",
            [agent, rule]
          )
        )[0] as any[]
      )[0];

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
      await pool.query(
        `INSERT INTO users(id,openId,name,isActive,costRate) VALUES
        (7,'u7','Pat Manager',1,60),(11,'u11','Alex',1,40),(12,'u12','Sam',1,40)`
      );
      await pool.query(
        "INSERT INTO time_codes(id,name,multiplier) VALUES(1,'Regular',1),(2,'Overtime',1.5)"
      );
      await pool.query("INSERT INTO companies(id,name) VALUES(1,'Valley Fab')");
      await pool.query("INSERT INTO equipment(id,name) VALUES(1,'90 t crane')");

      // ---- Job 1, active: a critical sequence five days out, held by a sheet at the EOR and a late promise. ----
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId) VALUES(1,1,'25-201','Mesa','active',7)`
      );
      await pool.query(
        `INSERT INTO tasks(id,projectId,name,status,startDate,finishDate,kind,isCritical,totalFloat) VALUES
        (201,1,'Seq 3','not_started','2026-12-14','2026-12-23','sequence',1,0),
        (202,1,'Seq 4','not_started','2026-12-28','2027-01-08','sequence',0,12)`
      );
      await pool.query(
        `INSERT INTO deliveries(id,projectId,loadNumber,fabricatorCompanyId,needDate,promisedDate,status,sequenceTaskId) VALUES
        (10,1,'L10',1,'2026-12-12','2026-12-17','scheduled',201),
        (12,1,'L12',1,'2026-12-05',NULL,'scheduled',NULL)`
      );
      await pool.query(
        `INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title,status,sentDate,ballInCourt,sequenceTaskId) VALUES
        (1,1,'E-201','e201','Roof framing','REV','2026-11-20','EOR',201),
        (2,1,'E-202','e202','Sections','REL','2026-11-10','Detailer',201)`
      );
      await pool.query(
        "INSERT INTO crew_roster(weekStart,userId,projectId) VALUES('2026-12-14',11,1),('2026-12-14',12,1)"
      );
      // Six report days: Pat 8 h at $60, Alex 8 h + 2 h OT at $40, crane $400. $480 + $440 + $400 = $1,320 a day.
      let rid = 1;
      for (const day of [
        "2026-12-01",
        "2026-12-02",
        "2026-12-03",
        "2026-12-04",
        "2026-12-07",
        "2026-12-08",
      ]) {
        await pool.query(
          "INSERT INTO daily_reports(id,projectId,reportDate,foremanId,status) VALUES(?,1,?,11,'submitted')",
          [rid, day]
        );
        await pool.query(
          "INSERT INTO daily_report_crew(reportId,userId,stHours,otHours) VALUES(?,7,8,0),(?,11,8,2)",
          [rid, rid]
        );
        await pool.query(
          "INSERT INTO daily_report_equipment(reportId,equipmentId,cost) VALUES(?,1,400)",
          [rid]
        );
        rid++;
      }

      // ---- Job 2, completed: four sequences with a baseline, for the replay. ----
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId,percentComplete) VALUES(2,1,'24-050','Canyon','completed',7,100)`
      );
      // Today's dates are the actuals; the plan lives in the baseline.
      await pool.query(
        `INSERT INTO tasks(id,projectId,name,status,startDate,finishDate,actualStart,actualFinish,kind) VALUES
        (301,2,'Seq 1','done','2026-03-02','2026-03-13','2026-03-02','2026-03-13','sequence'),
        (302,2,'Seq 2','done','2026-03-23','2026-04-03','2026-03-23','2026-04-03','sequence'),
        (303,2,'Seq 3','done','2026-04-06','2026-04-17','2026-04-06','2026-04-17','sequence'),
        (304,2,'Seq 4','done','2026-04-13','2026-04-24','2026-04-13','2026-04-24','sequence')`
      );
      const plan = (
        id: number,
        name: string,
        start: string,
        finish: string
      ) => ({
        taskId: id,
        name,
        kind: "sequence",
        isSummary: false,
        startDate: start,
        finishDate: finish,
        durationDays: 10,
        effortHours: 0,
        budgetCost: 0,
        plannedTons: 0,
      });
      await pool.query(
        "INSERT INTO baselines(id,projectId,name,taskData) VALUES(1,2,'Original',?)",
        [
          JSON.stringify([
            plan(301, "Seq 1", "2026-03-02", "2026-03-13"),
            plan(302, "Seq 2", "2026-03-16", "2026-03-27"),
            plan(303, "Seq 3", "2026-03-30", "2026-04-10"),
            plan(304, "Seq 4", "2026-04-13", "2026-04-24"),
          ]),
        ]
      );
      await pool.query("UPDATE projects SET activeBaselineId=1 WHERE id=2");
      await pool.query(
        `INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title,status,sentDate,returnedDate,ballInCourt,sequenceTaskId) VALUES
        (11,2,'S-1','s1','Seq 1 framing','REL','2026-02-02','2026-02-10','Detailer',301),
        (12,2,'S-2','s2','Seq 2 framing','REL','2026-02-16','2026-03-12','EOR',302),
        (13,2,'S-3','s3','Seq 3 framing','REL','2026-02-16','2026-02-20','Detailer',303),
        (14,2,'S-4','s4','Seq 4 framing','REL','2026-03-20','2026-03-27','Detailer',304)`
      );
      await pool.query(
        `INSERT INTO deliveries(id,projectId,loadNumber,fabricatorCompanyId,needDate,promisedDate,shippedDate,receivedDate,status,sequenceTaskId,createdAt) VALUES
        (21,2,'L1',1,'2026-02-27','2026-02-26','2026-02-25','2026-02-26','received',301,'2026-01-15'),
        (22,2,'L2',1,'2026-03-13','2026-03-18','2026-03-18','2026-03-20','received',302,'2026-01-15'),
        (23,2,'L3',1,'2026-03-27','2026-03-26','2026-03-25','2026-03-26','received',303,'2026-01-15'),
        (24,2,'L4',1,'2026-04-10','2026-04-09','2026-04-08','2026-04-09','received',304,'2026-01-15')`
      );
      // A report every working day Mar 2 to Apr 24, the one for Mar 9 entered two days late.
      for (
        let t = Date.parse("2026-03-02T00:00:00Z");
        t <= Date.parse("2026-04-24T00:00:00Z");
        t += 86_400_000
      ) {
        const day = new Date(t).toISOString().slice(0, 10);
        if ([0, 6].includes(new Date(t).getUTCDay())) continue;
        await pool.query(
          "INSERT INTO daily_reports(projectId,reportDate,status,createdAt) VALUES(2,?,'approved',?)",
          [
            day,
            day === "2026-03-09" ? "2026-03-11 15:00:00" : `${day} 17:00:00`,
          ]
        );
      }
    }, 60_000);

    afterAll(async () => {
      await pool?.end();
      await admin?.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin?.end();
    });

    it("ranks by float and dollars, names the owner and prices a day's delay", async () => {
      state.security = person(ALL);
      await runAgents({ force: true });
      const late = await row("delivery", "promised_late");
      expect(late.costPerDay).toBe(1320);
      // Five days of slip on a critical sequence.
      expect(late.dollarsAtRisk).toBe(6600);
      expect(late.floatDays).toBe(0);
      expect(late.ownerName).toBe("Valley Fab");
      expect(late.score).toBe(60 + 25 + 11);
      expect(late.scoreWhy).toBe(
        "high severity, on the critical path, $6,600 at risk"
      );
      expect(new Date(late.needBy).toISOString().slice(0, 10)).toBe(
        "2026-12-09"
      );

      const approval = await row("drawings", "approval");
      expect(approval.ownerName).toBe("EOR");
      expect(approval.score).toBe(35 + 25);

      // A proposal with no owner of its own falls to the PM.
      const seq = await row("schedule", "sequence");
      expect(seq.ownerName).toBe("Pat Manager");

      const h = await api.home();
      const all = [...h.needsYou, ...h.risks];
      expect(all[0].score).toBeGreaterThanOrEqual(all.at(-1)!.score);
      expect(h.needsYou.map(i => i.score)).toEqual(
        [...h.needsYou.map(i => i.score)].sort((a, b) => b - a)
      );
    });

    it("links sheets, loads and crew for one sequence into one flag", async () => {
      const chain = await row("chain", "sequence");
      expect(chain.title).toBe(
        "Seq 3: 1 sheet not released, 1 load at risk, crew of 2 booked Dec 14"
      );
      expect(chain.severity).toBe("high");
      expect(chain.chainKey).toBe("seq201");
      expect(chain.ownerName).toBe("EOR");
      expect(chain.dollarsAtRisk).toBe(6600);
      const links = chain.links as { stage: string; ok: boolean }[];
      expect(links.map(l => [l.stage, l.ok])).toEqual([
        ["drawings", false],
        ["fab", false],
        ["crew", false],
      ]);
      // The other agents' findings on the same sequence point at it.
      expect((await row("delivery", "promised_late")).chainKey).toBe("seq201");
      expect((await row("drawings", "unreleased")).chainKey).toBe("seq201");
      // Seq 4 has nothing tied to it and nothing broken: no linked risk.
      const [rows] = (await pool.query(
        "SELECT dedupeKey FROM agent_items WHERE agent='chain'"
      )) as any;
      expect(rows.map((r: any) => r.dedupeKey)).toEqual([
        "chain:sequence:t201",
      ]);
    });

    it("hides cost per day from people without the job's financials", async () => {
      state.security = person(ALL.filter(p => p !== "project.financials"));
      const h = await api.home();
      const late = [...h.needsYou, ...h.risks].find(
        i => i.rule === "promised_late"
      )!;
      expect(late.costPerDay).toBeNull();
      expect(late.dollarsAtRisk).toBeNull();
      expect(late.ownerName).toBe("Valley Fab");
      state.security = person(ALL);
    });

    it("logs approved, dismissed, ignored and resolved, and counts them per rule", async () => {
      state.security = person(ALL, true);
      const h = await api.home();
      const chain = h.needsYou.find(i => i.agent === "chain")!;
      await api.decide({ id: chain.id, decision: "approve" });
      const approval = h.needsYou.find(i => i.rule === "approval")!;
      await api.decide({ id: approval.id, decision: "dismiss" });

      // Next day: what was due yesterday and still has no decision was ignored. The sheet came back and the load
      // got a better promise: those clear.
      state.today = "2026-12-10";
      await pool.query(
        "UPDATE drawing_sheets SET status='REL', returnedDate='2026-12-10' WHERE id=1"
      );
      await pool.query(
        "UPDATE deliveries SET promisedDate='2026-12-11' WHERE id=10"
      );
      await runAgents({ force: true });
      const [events] = (await pool.query(
        "SELECT agent, rule, event FROM agent_events ORDER BY id"
      )) as any;
      const has = (agent: string, rule: string, event: string) =>
        events.some(
          (e: any) => e.agent === agent && e.rule === rule && e.event === event
        );
      expect(has("chain", "sequence", "approved")).toBe(true);
      expect(has("drawings", "approval", "dismissed")).toBe(true);
      // Load L12 was due a decision on Dec 9 and nobody touched it.
      expect(has("delivery", "late", "ignored")).toBe(true);
      expect(has("schedule", "sequence", "ignored")).toBe(false);
      expect(has("delivery", "promised_late", "resolved")).toBe(true);
      expect(has("drawings", "unreleased", "resolved")).toBe(true);
      // Ignored is logged once, not on every run.
      await runAgents({ force: true });
      const [again] = (await pool.query(
        "SELECT COUNT(*) AS n FROM agent_events WHERE event='ignored' AND rule='late' AND agent='delivery'"
      )) as any;
      expect(Number(again[0].n)).toBe(1);

      const stats = await api.rules();
      const chainStat = stats.find(s => s.agent === "chain")!;
      expect(chainStat).toMatchObject({ raised: 1, approved: 1 });
      expect(chainStat.medianHoursToDecide).not.toBeNull();
    });

    it("replays a finished job: what was flagged, when, and whether it was right", async () => {
      const r = await api.replay({ projectId: 2 });
      expect(r.baseline).toBe("Original");
      expect(r.from).toBe("2026-02-02");
      expect(r.to).toBe("2026-04-24");
      const ep = (agent: string, rule: string, subject: string) =>
        r.episodes.filter(
          e => e.agent === agent && e.rule === rule && e.subject === subject
        );

      // Seq 2: S-2 sat with the EOR from Feb 16 to Mar 12; the linked risk showed from Feb 23, 15 working days out.
      const chain2 = ep("chain", "sequence", "t302");
      expect(chain2[0]).toMatchObject({
        firstDay: "2026-02-23",
        impactDay: "2026-03-16",
        leadDays: 15,
        outcome: "Started Mar 23, 7 days after plan.",
      });
      expect(ep("drawings", "approval", "s12")[0]).toMatchObject({
        firstDay: "2026-02-26",
        lastDay: "2026-03-11",
        clearedDay: "2026-03-12",
        outcome: "Returned Mar 12.",
      });
      expect(ep("drawings", "unreleased", "t302")[0]).toMatchObject({
        firstDay: "2026-03-02",
        lastDay: "2026-03-11",
        leadDays: 10,
      });
      expect(ep("delivery", "late", "d22")[0]).toMatchObject({
        firstDay: "2026-03-16",
        lastDay: "2026-03-19",
        outcome: "Received Mar 20.",
      });
      expect(ep("schedule", "overdue", "t302")[0]).toMatchObject({
        firstDay: "2026-03-30",
        lastDay: "2026-04-03",
        outcome: "Finished Apr 3.",
      });
      expect(ep("crew", "daily_report", "p2:2026-03-09")[0]).toMatchObject({
        firstDay: "2026-03-10",
        lastDay: "2026-03-10",
        outcome: "Entered Mar 11.",
      });

      // Two sequences started late. Seq 2 was flagged in time; Seq 3 slipped with nothing upstream to see.
      // Seq 1 and Seq 4 were flagged while a sheet was briefly out, and started on time.
      expect(r.backtest).toEqual({
        lateStarts: 2,
        caught: 1,
        missed: 1,
        falseAlarms: 2,
        medianLeadDays: 15,
      });
      expect(r.sequences.map(s => [s.name, s.daysLate, s.flaggedFrom])).toEqual(
        [
          ["Seq 1", 0, "2026-02-09"],
          ["Seq 2", 7, "2026-02-23"],
          ["Seq 3", 7, null],
          ["Seq 4", 0, "2026-03-23"],
        ]
      );
      const rule = r.rules.find(x => x.rule === "sequence")!;
      expect(rule.episodes).toBe(3);
      expect(r.notes[0]).toContain("Original");
    });

    it("replays only for administrators", async () => {
      state.security = person(ALL);
      const pm = agentsRouter.createCaller({
        user: { id: 7, name: "Pat Manager", isActive: true, role: "user" },
      } as any);
      await expect(pm.replay({ projectId: 2 })).rejects.toThrow();
    });
  }
);
