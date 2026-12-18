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
  created: [] as unknown[],
  drafted: [] as unknown[],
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
vi.mock("../calendars", () => ({ orgToday: async () => "2026-12-22" }));
vi.mock("../events", () => ({
  notifyUsers: async (userIds: number[]) => userIds,
}));
// The log and drawing-review code paths have their own tests; here we check what the agent asks them to do.
vi.mock("../../routers", () => ({
  appRouter: {
    createCaller: () => ({
      wf: {
        create: async (input: unknown) => {
          state.created.push(input);
          return { id: 99, number: 2, label: "DI-002" };
        },
      },
    }),
  },
}));
vi.mock("../assistant/drawingReview", () => ({
  draftRfis: async (_ctx: unknown, input: unknown) => {
    state.drafted.push(input);
    return {
      created: [{ findingId: 1, id: 50, label: "RFI-008" }],
      skipped: [],
    };
  },
}));
import { agentsRouter } from "../../routers/agents";
import { runAgents } from "./index";

const url = process.env.POSTING_TEST_MYSQL;

function person(privs: string[]): SecurityData {
  return {
    userId: 7,
    isAdmin: false,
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
    pmProjectIds: new Set([1]),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([[1, 1]]),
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
];

(url ? describe : describe.skip)(
  "deliveries, drawings, financial and logs agents against real MySQL",
  () => {
    const name = `keystone_agents2_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const api = agentsRouter.createCaller({
      user: { id: 7, name: "Pat Manager", isActive: true, role: "user" },
    } as any);
    const of = async (agent: string) =>
      (
        (
          await pool.query(
            "SELECT rule, severity, title, detail FROM agent_items WHERE agent=? AND status='open' ORDER BY rule, id",
            [agent]
          )
        )[0] as {
          rule: string;
          severity: string;
          title: string;
          detail: string;
        }[]
      ).map(r => `${r.rule} ${r.severity}: ${r.title}`);
    const item = async (rule: string) => {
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
      await pool.query(
        "INSERT INTO users(id,openId,name,isActive) VALUES(7,'u7','Pat Manager',1),(11,'u11','Alex',1)"
      );
      await pool.query(
        `INSERT INTO projects(id,workspaceId,code,name,state,managerId,budget,projectedCost,contractType,percentComplete)
         VALUES(1,1,'25-101','Riverside','active',7,100000,110000,'tm',40)`
      );
      await pool.query("INSERT INTO companies(id,name) VALUES(1,'Valley Fab')");
      await pool.query(
        "INSERT INTO tasks(id,projectId,name,status,startDate,finishDate,kind) VALUES(101,1,'Sequence 2','not_started','2026-12-24','2027-01-08','sequence')"
      );
      await pool.query(
        `INSERT INTO deliveries(id,projectId,loadNumber,fabricatorCompanyId,needDate,promisedDate,shippedDate,receivedDate,status,shortageNotes,sequenceTaskId) VALUES
        (1,1,'L1',1,'2026-12-24',NULL,NULL,NULL,'scheduled',NULL,101),
        (2,1,'L2',1,'2026-12-20',NULL,NULL,NULL,'scheduled',NULL,NULL),
        (3,1,'L3',1,'2027-01-10','2027-01-15',NULL,NULL,'scheduled',NULL,NULL),
        (4,1,'L4',1,'2026-12-30','2026-12-14','2026-12-15',NULL,'shipped',NULL,NULL),
        (5,1,'L5',1,'2026-12-18',NULL,'2026-12-17','2026-12-18','received_short','2 beams short, B12 and B14',NULL),
        (6,1,'L6',1,'2026-12-18',NULL,'2026-12-17','2026-12-18','damaged',NULL,NULL),
        (7,1,'L7',1,'2026-12-18',NULL,'2026-12-17','2026-12-18','received',NULL,NULL)`
      );
      await pool.query(
        `INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title,status,sentDate,sequenceTaskId,currentRev) VALUES
        (1,1,'E-101','e101','Framing plan','REV','2026-12-01',101,2),
        (2,1,'E-102','e102','Sections','REL',NULL,101,1)`
      );
      const finding = (id: number, severity: string) => ({
        id,
        severity,
        category: "elevation",
        title: `Finding ${id}`,
        description: "",
        locations: [{ sheet: "E-101", where: "Grid A" }],
        evidence: null,
        confidence: "high",
        recommendation: null,
        rfi: {
          subject: "s",
          toParty: "EOR",
          reference: "E-101",
          question: "q",
          proposedSolution: null,
          impact: null,
          costImpact: "tbd",
        },
        duplicateOf: null,
        status: "open",
        rfiItemId: null,
        rfiLabel: null,
      });
      await pool.query(
        "INSERT INTO drawing_reviews(id,projectId,userId,title,status,sheets,findings) VALUES(1,1,7,'Level 2 framing','done',?,?)",
        [
          JSON.stringify([
            {
              sheetId: 1,
              sheetNumber: "E-101",
              title: null,
              revision: 1,
              mode: "visual",
              note: null,
            },
          ]),
          JSON.stringify([finding(1, "critical"), finding(2, "minor")]),
        ]
      );
      await pool.query(
        "INSERT INTO sov_lines(projectId,itemNo,description,scheduledValue) VALUES(1,1,'Erect steel',100000)"
      );
      await pool.query(
        "INSERT INTO pay_apps(id,projectId,number,periodTo,status) VALUES(1,1,1,'2026-11-30','draft')"
      );
      await pool.query(
        `INSERT INTO wf_apps(id,\`key\`,name,pluralName,numberPrefix) VALUES
        (1,'rfi','RFI','RFIs','RFI'),(2,'co','Change Order','Change Orders','CO'),(3,'delivery_issue','Delivery Issue','Delivery Issues','DI'),(4,'punch','Punch','Punch','PL')`
      );
      await pool.query(
        `INSERT INTO wf_items(id,appId,projectId,number,title,stateId,dueDate,responsibleParty,assigneeId,costImpact,linkedDeliveryId,createdAt) VALUES
        (10,1,1,7,'Beam elevation at grid A',1,'2026-12-19','eor',11,0,NULL,'2026-12-10'),
        (11,2,1,2,'Added moment frames',1,NULL,NULL,NULL,30000,NULL,'2026-11-01'),
        (12,3,1,1,'L6 damaged',1,NULL,NULL,NULL,0,6,'2026-12-18'),
        (13,4,1,1,'Touch-up paint',1,'2026-12-01',NULL,NULL,0,NULL,'2026-12-01'),
        (14,1,1,8,'Embed plate size',2,'2026-12-05','eor',11,0,NULL,'2026-11-20')`
      );
      // RFI-008 is past due but the engineer has answered it: the ball is back with us, so it is not chased.
      await pool.query(
        "INSERT INTO wf_states(id,appId,name,category) VALUES(1,1,'Open','start'),(2,1,'Answered','active')"
      );
      await pool.query(
        "INSERT INTO readiness_records(id,projectId,kind,ref,linkType,linkId) VALUES(1,1,'rfi','RFI-007','log',10)"
      );
      await pool.query(
        "INSERT INTO task_gates(projectId,taskId,recordId) VALUES(1,101,1)"
      );
      await pool.query(
        "INSERT INTO time_entries(userId,projectId,entryDate,hours,state,billAmount) VALUES(11,1,'2026-12-01',8,'approved',900)"
      );
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      state.security = person(ALL);
      state.settings.clear();
      state.created = [];
      state.drafted = [];
      await pool.query("DELETE FROM agent_items");
      await runAgents({ force: true });
    });

    it("deliveries: each load lands on one rule; loads with a delivery issue or received whole are left alone", async () => {
      expect(await of("delivery")).toEqual([
        "in_transit medium: Load L4 shipped Dec 15, not received",
        "late high: Load L2 2 days late",
        "no_promise high: Load L1 (Sequence 2) needed in 2 days, no promise date",
        "promised_late medium: Load L3 promised 5 days after need",
        "short high: Load L5 received short, no delivery issue",
      ]);
    });

    it("drawings: slow approval, unreleased sheets, findings with no RFI, revisions not reviewed", async () => {
      expect(await of("drawings")).toEqual([
        "approval medium: 1 sheet in review over 10 days",
        "findings high: 1 review finding needs an RFI",
        "unreleased high: Sequence 2: 1 of 2 sheets not released",
        "unreviewed low: 1 sheet has a new revision since the last review",
      ]);
    });

    it("financial: over budget, pay apps, open change orders, unbilled T&M", async () => {
      expect(await of("financial")).toEqual([
        "change_orders high: $30,000 in change orders open over 14 days",
        "over_budget high: Forecast $10,000 over budget (10.0%)",
        "pay_app medium: No pay application for December",
        "pay_app_draft high: Pay application #1 still a draft",
        "unbilled medium: $900 of approved T&M time not invoiced",
      ]);
    });

    it("logs: an overdue RFI that gates a sequence is high; answered RFIs and punch lists are not chased", async () => {
      expect(await of("logs")).toEqual([
        "overdue high: RFI-007 past due: Beam elevation at grid A",
      ]);
      const rfi = await item("overdue");
      expect(rfi.detail).toBe(
        "due Dec 19 · ball in court EOR · holds Sequence 2"
      );
      expect(rfi.actionLabel).toBe("Remind 2 people");
    });

    it("approving a short load opens a delivery issue linked to it", async () => {
      const short = await item("short");
      expect(short.actionLabel).toBe("Open a delivery issue");
      expect(await api.decide({ id: short.id, decision: "approve" })).toEqual({
        status: "done",
        result: "Opened DI-002.",
      });
      expect(state.created).toEqual([
        expect.objectContaining({
          appKey: "delivery_issue",
          projectId: 1,
          linkedDeliveryId: 5,
          customFields: { load_number: "L5", issue_type: "short" },
        }),
      ]);
    });

    it("approving review findings drafts the RFIs through the drawing review", async () => {
      const f = await item("findings");
      expect(f.actionLabel).toBe("Draft 1 RFI");
      const r = await api.decide({ id: f.id, decision: "approve" });
      expect(r.result).toMatch(/^Drafted RFI-008\./);
      expect(state.drafted).toEqual([{ reviewId: 1, findingIds: [1] }]);
    });

    it("keeps money from people who may not see the job's financials", async () => {
      state.security = person(ALL.filter(p => p !== "project.financials"));
      const h = await api.home();
      expect(
        [...h.needsYou, ...h.risks].some(i => i.agent === "financial")
      ).toBe(false);
      expect(h.agents.find(a => a.key === "financial")?.open).toBe(0);
    });
  }
);
