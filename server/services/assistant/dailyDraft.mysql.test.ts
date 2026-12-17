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
  sent: [] as any[],
  answers: [] as unknown[],
  read: [] as string[],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
vi.mock("./files", async importOriginal => ({
  ...(await importOriginal<typeof import("./files")>()),
  storedBytes: async (key: string) => {
    state.read.push(key);
    return Buffer.from(`bytes:${key}`);
  },
}));
vi.mock("../calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../calendars")>()),
  orgToday: async () => "2026-12-14",
}));
import { assistantConfig } from "./config";
import { draftDailyReport } from "./dailyDraft";
import { draftStats, linkDraft, scoreDraftOnSubmit } from "./draftOutcome";

const fetchImpl = (async (_u: unknown, init: any) => {
  const body = JSON.parse(init.body);
  state.sent.push(body);
  if (["tool", "any"].includes(body.tool_choice?.type))
    return new Response(
      JSON.stringify({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "tool_choice not supported",
        },
      }),
      { status: 400 }
    );
  return new Response(JSON.stringify(state.answers.shift()), { status: 200 });
}) as unknown as typeof fetch;
const config = assistantConfig({
  ANTHROPIC_API_KEY: "test-key",
  ASSISTANT_USER_IDS: "1,2",
});
const usage = { input_tokens: 4000, output_tokens: 600 };
const toolAnswer = (input: object) => ({
  content: [{ type: "tool_use", id: "t1", name: "fill_daily_report", input }],
  stop_reason: "tool_use",
  usage,
  model: "claude-sonnet-5-5",
});
const user = (id: number, role = "admin") =>
  ({
    user: { id, name: `U${id}`, isActive: true, accessType: "full", role },
  }) as any;

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)(
  "daily report draft against real MySQL",
  () => {
    const name = `keystone_dailydraft_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const draft = (over: object = {}, ctx = user(1)) =>
      draftDailyReport(
        ctx,
        {
          projectId: 1,
          reportDate: "2026-12-14",
          notes:
            "Mike and Dan 10 hrs, 2 OT. Jose too. Set L2 cols seq 3, 24 pcs 12 tons. Grove 6 hrs.",
          ...over,
        },
        { fetchImpl, config }
      );

    beforeAll(async () => {
      delete process.env.SHARED_HOSTING;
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
        "INSERT INTO job_roles(id,name) VALUES(3,'Ironworker foreman'),(4,'Connector')"
      );
      await pool.query(
        `INSERT INTO users(id,openId,name,role,isActive,jobRoleId) VALUES
       (1,'u1','Nick','admin',1,NULL),(2,'u2','Viewer','user',1,NULL),
       (11,'u11','Mike Torres','user',1,3),(12,'u12','Dan Reyes','user',1,4),
       (13,'u13','Old Hand','user',0,4)`
      );
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'26-006','CAMI')"
      );
      await pool.query(
        "INSERT INTO equipment(id,name) VALUES(21,'Grove RT890E')"
      );
      await pool.query(
        `INSERT INTO tasks(id,projectId,parentId,name,kind,isSummary,status,startDate) VALUES
       (30,1,NULL,'Erection','task',1,'in_progress','2026-12-01'),
       (31,1,30,'Seq 3 L2 columns + beams','sequence',0,'in_progress','2026-12-10'),
       (32,1,30,'Seq 1 L1','sequence',0,'complete','2026-11-20')`
      );
      await pool.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(41,1,'2026-12-13','approved')"
      );
      await pool.query(
        "INSERT INTO daily_report_crew(reportId,userId,jobRoleId,stHours,otHours) VALUES(41,11,3,8,0),(41,12,4,8,0)"
      );
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(() => {
      state.sent.length = 0;
      state.answers.length = 0;
      state.read.length = 0;
    });

    it("sends the job's real lists and the photos, asks without forcing the tool, and returns only safe lines", async () => {
      state.answers.push(
        toolAnswer({
          workPerformed: "Set L2 columns, sequence 3.",
          safetyNotes: "",
          delayNotes: "",
          crew: [
            { userId: 11, name: "Mike", stHours: 8, otHours: 2 },
            { userId: 12, name: "Dan", stHours: 8, otHours: 2 },
            { userId: null, name: "Jose", stHours: 8, otHours: 2 },
            { userId: 13, name: "Old Hand", stHours: 8 },
          ],
          equipment: [{ equipmentId: 21, name: "Grove", operatingHours: 6 }],
          progress: [
            { taskId: 31, name: "Seq 3", tons: 12, pieces: 24 },
            { taskId: 30, name: "Erection", tons: 12 },
            { taskId: 32, name: "Seq 1", tons: 1 },
          ],
          questions: [],
        })
      );
      const out = await draft({
        photos: [{ mimeType: "image/jpeg", base64: "/9j/4AAQ" }],
      });
      const body = state.sent[0];
      expect(body.tool_choice).toBeUndefined();
      expect(body.tools.map((t: any) => t.name)).toEqual(["fill_daily_report"]);
      const content = body.messages[0].content;
      const text = content[0].text as string;
      expect(text).toMatch(/11 \| Mike Torres \| 3/);
      expect(text).not.toMatch(/Old Hand/); // inactive
      expect(text).toMatch(/31 \| .*Seq 3 L2 columns/);
      expect(text).not.toMatch(/30 \| .*Erection/); // summary: progress goes on leaves only
      expect(text).not.toMatch(/Seq 1 L1/); // complete
      expect(text).toMatch(/Previous report \(2026-12-13\)/);
      expect(text).toMatch(/userId 11, craft 3, 8 ST/);
      expect(text).toMatch(/Mike and Dan 10 hrs/);
      expect(content.some((b: any) => b.type === "image")).toBe(true);

      expect(
        out.crew.map(c => [c.userId, c.stHours, c.otHours, c.jobRoleId])
      ).toEqual([
        [11, 8, 2, 3],
        [12, 8, 2, 4],
      ]);
      expect(out.equipment).toEqual([
        {
          equipmentId: 21,
          name: "Grove RT890E",
          operatingHours: 6,
          standbyHours: 0,
        },
      ]);
      expect(out.progress.map(p => p.taskId)).toEqual([31]);
      expect(out.checks.join("\n")).toMatch(/"Jose" matches no one/);
      expect(out.checks.join("\n")).toMatch(/"Old Hand" matches no one/);
      expect(out.photosRead).toBe(1);
      const [rows] = (await pool.query(
        "SELECT COUNT(*) n FROM assistant_usage WHERE userId=1"
      )) as any;
      expect(Number(rows[0].n)).toBe(1);
      // Nothing was written to the report tables.
      const [reports] = (await pool.query(
        "SELECT COUNT(*) n FROM daily_reports"
      )) as any;
      expect(Number(reports[0].n)).toBe(1);
    });

    it("asks once more when the model answers in words", async () => {
      state.answers.push(
        {
          content: [{ type: "text", text: "Here is the report: ..." }],
          stop_reason: "end_turn",
          usage,
          model: "claude-sonnet-5-5",
        },
        toolAnswer({
          workPerformed: "Set columns.",
          crew: [],
          equipment: [],
          progress: [],
          questions: ["Hours for Jose?"],
        })
      );
      const out = await draft();
      expect(state.sent).toHaveLength(2);
      expect(state.sent[1].messages.at(-1).content).toMatch(
        /Call the fill_daily_report tool/
      );
      expect(out.workPerformed).toBe("Set columns.");
      expect(out.checks).toEqual(["Hours for Jose?"]);
    });

    it("reads the photos already attached to the report: latest version, images only, too-large ones listed as checks", async () => {
      await pool.query(
        `INSERT INTO documents(id,projectId,entityType,entityId,name,isDeleted) VALUES
         (51,1,'dailyReport',41,'L2 cols.jpg',0),
         (52,1,'dailyReport',41,'Sheet.pdf',0),
         (53,1,'dailyReport',41,'Deleted.jpg',1),
         (54,1,'dailyReport',41,'Huge.png',0),
         (55,1,'rfi',41,'Other entity.jpg',0)`
      );
      await pool.query(
        `INSERT INTO document_versions(documentId,revision,fileKey,url,fileName,size,mimeType) VALUES
         (51,'0','k/old.jpg','u','L2 cols.jpg',1000,'image/jpeg'),
         (51,'1','k/new.jpg','u','L2 cols.jpg',1200,'image/jpeg'),
         (52,'0','k/sheet.pdf','u','Sheet.pdf',1000,'application/pdf'),
         (53,'0','k/deleted.jpg','u','Deleted.jpg',1000,'image/jpeg'),
         (54,'0','k/huge.png','u','Huge.png',9000000,'image/png'),
         (55,'0','k/other.jpg','u','Other entity.jpg',1000,'image/jpeg')`
      );
      state.answers.push(
        toolAnswer({
          workPerformed: "Set columns.",
          crew: [],
          equipment: [],
          progress: [],
          questions: [],
        })
      );
      const out = await draft({ notes: "", reportId: 41 });
      expect(state.read).toEqual(["k/new.jpg"]);
      const images = state.sent[0].messages[0].content.filter(
        (b: any) => b.type === "image"
      );
      expect(images).toHaveLength(1);
      expect(images[0].source.data).toBe(
        Buffer.from("bytes:k/new.jpg").toString("base64")
      );
      expect(out.photosRead).toBe(1);
      expect(out.checks.join("\n")).toMatch(/Photos not read.*Huge\.png/);

      // A report on another job reads nothing.
      state.sent.length = 0;
      state.read.length = 0;
      await expect(
        draft({ notes: "", reportId: 41, projectId: 2 } as any)
      ).rejects.toThrow();
      expect(state.read).toEqual([]);
    });

    it("stores the draft, links it on save for its own author only, and scores the first submit", async () => {
      state.answers.push(
        toolAnswer({
          workPerformed: "Set columns.",
          crew: [
            { userId: 11, name: "Mike", stHours: 8, otHours: 2 },
            { userId: 12, name: "Dan", stHours: 8, otHours: 2 },
          ],
          equipment: [],
          progress: [{ taskId: 31, name: "Seq 3", tons: 12, pieces: 24 }],
          questions: [],
        })
      );
      const out = await draft();
      const [[row]] = (await pool.query(
        "SELECT projectId,userId,reportId,`lines` FROM daily_ai_drafts WHERE id=?",
        [out.draftId]
      )) as any;
      expect(row.projectId).toBe(1);
      expect(row.userId).toBe(1);
      expect(row.reportId).toBeNull();
      const lines =
        typeof row.lines === "string" ? JSON.parse(row.lines) : row.lines;
      expect(lines.crew).toEqual([
        { userId: 11, stHours: 8, otHours: 2 },
        { userId: 12, stHours: 8, otHours: 2 },
      ]);

      await pool.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(42,1,'2026-12-14','draft')"
      );
      await linkDraft(out.draftId, 42, 1, 2); // someone else's draft: not linked
      await linkDraft(out.draftId, 42, 2, 1); // wrong job: not linked
      const linked = async () =>
        (
          (await pool.query("SELECT reportId FROM daily_ai_drafts WHERE id=?", [
            out.draftId,
          ])) as any
        )[0][0].reportId;
      expect(await linked()).toBeNull();
      await linkDraft(out.draftId, 42, 1, 1);
      expect(await linked()).toBe(42);

      // Foreman fixed Dan's OT and added Jose; tons went in as drafted.
      await pool.query(
        `INSERT INTO users(id,openId,name,role,isActive) VALUES(14,'u14','Jose Ruiz','user',1)`
      );
      await pool.query(
        "INSERT INTO daily_report_crew(reportId,userId,jobRoleId,stHours,otHours) VALUES(42,11,3,8,2),(42,12,4,8,1),(42,14,4,8,0)"
      );
      await pool.query(
        "INSERT INTO daily_report_progress(reportId,projectId,taskId,reportDate,tons,pieces) VALUES(42,1,31,'2026-12-14',12,24)"
      );
      await scoreDraftOnSubmit(42);
      const [[scored]] = (await pool.query(
        "SELECT submittedAt,hoursKept,tonsKept,outcome FROM daily_ai_drafts WHERE id=?",
        [out.draftId]
      )) as any;
      expect(scored.submittedAt).not.toBeNull();
      expect(scored.hoursKept).toBe(0);
      expect(scored.tonsKept).toBe(1);
      const outcome =
        typeof scored.outcome === "string"
          ? JSON.parse(scored.outcome)
          : scored.outcome;
      expect(outcome).toMatchObject({ crewChanged: 1, linesAdded: 1 });

      // A resubmit after a reopen doesn't rescore.
      await pool.query(
        "UPDATE daily_report_crew SET otHours=2 WHERE reportId=42"
      );
      await scoreDraftOnSubmit(42);
      const [[again]] = (await pool.query(
        "SELECT hoursKept FROM daily_ai_drafts WHERE id=?",
        [out.draftId]
      )) as any;
      expect(again.hoursKept).toBe(0);

      const stats = await draftStats(1);
      expect(stats).toMatchObject({
        saved: 1,
        submitted: 1,
        hoursScored: 1,
        hoursKept: 0,
        tonsScored: 1,
        tonsKept: 1,
        linesAdded: 1,
      });
      expect(stats.drafts).toBeGreaterThanOrEqual(1);
    });

    it("refuses someone who cannot write reports on the job, before any model call", async () => {
      await expect(draft({}, user(2, "user"))).rejects.toThrow();
      expect(state.sent).toHaveLength(0);
    });
  }
);
