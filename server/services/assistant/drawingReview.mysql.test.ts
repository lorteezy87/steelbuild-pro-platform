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
import { PDFDocument, StandardFonts } from "pdf-lib";

const state = vi.hoisted(() => ({
  d: null as any,
  files: new Map<string, Buffer>(),
  sent: [] as any[],
  answers: [] as unknown[],
}));
vi.mock("../../db", () => ({ db: async () => state.d }));
vi.mock("../calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../calendars")>()),
  orgToday: async () => "2026-12-03",
}));
vi.mock("./files", async importOriginal => ({
  ...(await importOriginal<typeof import("./files")>()),
  storedBytes: async (key: string) =>
    state.files.get(key) ?? {
      kind: "unsupported",
      text: "",
      note: "The stored file is missing.",
    },
}));
import { installApp } from "../../bootstrap";
import { APP_PRESETS } from "../../bootstrap/presets";
import { assistantConfig } from "./config";
import {
  draftRfis,
  flushDrawingReviews,
  getReview,
  REVIEW_STALE_MS,
  runDrawingReview,
  setFindingStatus,
} from "./drawingReview";
import { appRouter } from "../../routers";

async function pdf(pages: string[][]) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([1224, 792]);
    lines.forEach((line, i) =>
      page.drawText(line, { x: 40, y: 740 - i * 20, size: 12, font })
    );
  }
  return Buffer.from(await doc.save());
}

const finding = (over: Record<string, unknown> = {}) => ({
  severity: "major",
  category: "member",
  title: "Grid C/3-4 beam: W21x44 on S-201 vs W24 in 5/S-501",
  description: "Plan and detail disagree on the beam depth.",
  locations: [
    { sheet: "S-201", where: "Grid C / 3-4" },
    { sheet: "S501", where: "Detail 5" },
  ],
  evidence: "W21X44",
  confidence: "high",
  recommendation: "Hold B-204.",
  rfi: {
    subject: "Grid C/3-4 beam size conflict S-201 vs 5/S-501",
    toParty: "EOR",
    reference: "S-201 grid C/3-4; 5/S-501",
    question: "Which beam size governs at grid C between 3 and 4?",
    proposedSolution: "We propose W24 per 5/S-501. Please confirm or advise.",
    impact: "Holds sequence 2.",
    costImpact: "tbd",
  },
  ...over,
});
const toolAnswer = (findings: unknown[], extra: object = {}) => ({
  content: [
    {
      type: "tool_use",
      id: "t1",
      name: "report_findings",
      input: { summary: "One size conflict.", findings },
    },
  ],
  stop_reason: "tool_use",
  usage: { input_tokens: 20_000, output_tokens: 1_500 },
  model: "claude-sonnet-5-5",
  ...extra,
});
const fetchImpl = (async (_u: unknown, init: any) => {
  const body = JSON.parse(init.body);
  state.sent.push(body);
  // Same refusal the live model (claude-sonnet-5-5) gives to a forced tool call.
  if (["tool", "any"].includes(body.tool_choice?.type))
    return new Response(
      JSON.stringify({
        type: "error",
        error: {
          type: "invalid_request_error",
          message:
            'tool_choice: type "tool" and "any" are not supported for this model.',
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
const user = (id: number, role = "admin") =>
  ({
    user: { id, name: `U${id}`, isActive: true, accessType: "full", role },
  }) as any;

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("drawing review against real MySQL", () => {
  const name = `keystone_review_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const nick = user(1);
  const review = (sheetIds: number[], ctx = nick, over: object = {}) =>
    runDrawingReview(
      ctx,
      {
        projectId: 1,
        sheetIds,
        stage: "fabrication",
        focus: "Level 3 beams",
        visual: true,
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
    await installApp(state.d, APP_PRESETS.find(p => p.key === "rfi")!, 0);
    await pool.query(
      "INSERT INTO users(id,openId,name,role,isActive) VALUES(1,'u1','Nick','admin',1),(2,'u2','Viewer','user',1)"
    );
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'26-004','CAMI'),(2,1,'25-014','Madison')"
    );
    await pool.query(
      `INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title) VALUES
       (11,1,'S-201','s201','Level 3 framing plan'),(12,1,'S-501','s501','Connection details'),
       (13,1,'S-900','s900','Not drawn yet'),(21,2,'S-101','s101','Other job')`
    );
    await pool.query(
      `INSERT INTO drawing_revisions(sheetId,number,state,fileKey,fileName,mimeType) VALUES
       (11,0,'superseded','k/old201.pdf','S-201.pdf','application/pdf'),
       (11,1,'issued','k/s201.pdf','S-201.pdf','application/pdf'),
       (12,0,'issued','k/s501.pdf','S-501.pdf','application/pdf'),
       (13,0,'draft',NULL,NULL,NULL)`
    );
    state.files.set(
      "k/s201.pdf",
      await pdf([
        ["LEVEL 3 FRAMING PLAN", "B-204 W21X44 GRID C 3-4", "SEE 5/S-501"],
      ])
    );
    state.files.set(
      "k/s501.pdf",
      await pdf(
        Array.from({ length: 5 }, (_, i) => [
          `DETAIL ${i + 1}`,
          "MOMENT CONNECTION W24",
          "3/4 A325 BOLTS",
        ])
      )
    );
  }, 90_000);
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
  });

  it("sends a short sheet as a picture and a long one as text, does not force a tool (the model refuses it), and saves checked findings", async () => {
    state.answers.push(
      toolAnswer([
        finding(),
        finding({ title: "Ghost sheet", locations: [{ sheet: "A-101" }] }),
        finding({
          severity: "minor",
          title: "Bolt grade not stated on S-501",
          rfi: null,
          locations: [{ sheet: "S-501", where: "Detail 3" }],
        }),
      ])
    );
    const r = await review([12, 11]);
    const body = state.sent[0];
    expect(body.tool_choice).toBeUndefined();
    expect(body.tools.map((t: any) => t.name)).toEqual(["report_findings"]);
    expect(body.max_tokens).toBe(16_000);
    const content = body.messages[0].content;
    const doc = content.find((b: any) => b.type === "document");
    expect(doc.title).toBe("S-201");
    expect(
      Buffer.from(doc.source.data, "base64").equals(
        state.files.get("k/s201.pdf")!
      )
    ).toBe(true);
    const text = content.map((b: any) => b.text ?? "").join("\n");
    expect(text).toContain("=== Sheet S-501");
    expect(text).toContain("MOMENT CONNECTION W24");
    expect(text).toContain("Level 3 beams");
    expect(text).toContain("S-900 Not drawn yet");
    expect(text).not.toContain("S-101");
    expect(body.system[0].text).toContain("ERECTOR");

    expect(r.sheets.map(s => [s.sheetNumber, s.revision, s.mode])).toEqual([
      ["S-201", 1, "visual"],
      ["S-501", 0, "text"],
    ]);
    expect(r.sheets[1].note).toMatch(/5 pages/);
    expect(r.findings.map(f => [f.id, f.severity, f.title])).toEqual([
      [1, "major", "Grid C/3-4 beam: W21x44 on S-201 vs W24 in 5/S-501"],
      [2, "minor", "Bolt grade not stated on S-501"],
    ]);
    expect(r.findings[0].locations[1].sheet).toBe("S-501");
    expect(r.counts).toMatchObject({ total: 2, major: 1, rfis: 1, drafted: 0 });
    expect(r.costUsd).toBeGreaterThan(0);
    const [[usage]] = (await pool.query(
      "SELECT COUNT(*) n, SUM(inputTokens) t FROM assistant_usage"
    )) as any;
    expect(usage).toMatchObject({ n: 1 });
  });

  it("creates RFI drafts in Draft, links them to the finding, and never drafts the same finding twice", async () => {
    const api = appRouter.createCaller(nick);
    const [first] = await api.assistant.review.list({ projectId: 1 });
    const out = await draftRfis(nick, {
      reviewId: first.id,
      findingIds: [1, 2, 1, 99],
    });
    expect(out.created).toEqual([
      { findingId: 1, id: expect.any(Number), label: "RFI-001" },
    ]);
    expect(out.skipped.map(s => [s.findingId, s.why])).toEqual([
      [2, "no RFI suggested (internal action only)"],
      [99, "not found"],
    ]);
    const item = await api.wf.get({ id: out.created[0].id });
    expect(item.states.find(s => s.id === item.item.stateId)?.name).toBe(
      "Draft"
    );
    expect(item.item).toMatchObject({
      priority: "high",
      responsibleParty: "eor",
      projectId: 1,
    });
    expect(item.customFields).toMatchObject({
      reference: "S-201 grid C/3-4; 5/S-501",
      to_party: "EOR",
      cost_impact: "tbd",
    });
    expect(String(item.customFields.question)).toContain(
      "Which beam size governs"
    );
    expect(item.item.description).toContain(`drawing review #${first.id}`);

    const again = await draftRfis(nick, {
      reviewId: first.id,
      findingIds: [1],
    });
    expect(again.created).toEqual([]);
    expect(again.skipped[0].why).toMatch(/already drafted as RFI-001/);
    expect(again.review.findings[0]).toMatchObject({
      status: "drafted",
      rfiLabel: "RFI-001",
    });
    await expect(
      setFindingStatus(nick, {
        reviewId: first.id,
        findingId: 1,
        status: "dismissed",
      })
    ).rejects.toThrow(/Already drafted/);
    const dismissed = await setFindingStatus(nick, {
      reviewId: first.id,
      findingId: 2,
      status: "dismissed",
    });
    expect(dismissed.counts.total).toBe(1);
  });

  it("tells the next review about open RFIs and reads them back through the chat lookup", async () => {
    state.answers.push(
      toolAnswer([finding({ duplicateOf: "RFI-001", rfi: null })])
    );
    const r = await review([11]);
    const text = state.sent[0].messages[0].content
      .map((b: any) => b.text ?? "")
      .join("\n");
    expect(text).toContain(
      "RFI-001: Grid C/3-4 beam size conflict S-201 vs 5/S-501 [S-201 grid C/3-4; 5/S-501]"
    );
    expect(r.findings[0].duplicateOf).toBe("RFI-001");

    const { runTool } = await import("./tools");
    const bySheet = JSON.parse(
      (await runTool(nick, "drawing_reviews", { sheetNumber: "s501" }, 1)).text
    );
    expect(bySheet.map((f: any) => f.title)).toContain(
      "Grid C/3-4 beam: W21x44 on S-201 vs W24 in 5/S-501"
    );
    const list = JSON.parse(
      (await runTool(nick, "drawing_reviews", {}, 1)).text
    );
    expect(list).toHaveLength(2);
  });

  it("refuses sheets from another job, unreadable-only sets, too many sheets, and users without the assistant", async () => {
    await expect(review([11, 21])).rejects.toThrow(/not on this job/);
    await expect(review([13])).rejects.toThrow(
      /None of the chosen sheets could be read: S-900/
    );
    await expect(
      review(Array.from({ length: 21 }, (_, i) => i + 100))
    ).rejects.toThrow(/1 to 20 sheets/);
    await expect(review([11], user(3, "user"))).rejects.toThrow(
      /not turned on/
    );
    expect(state.sent).toHaveLength(0);
  });

  it("stops at the monthly budget before calling the provider", async () => {
    await pool.query(
      "INSERT INTO assistant_usage(userId,month,model,inputTokens,outputTokens,costUsd) VALUES(1,'2026-12','m',1,1,60)"
    );
    await expect(review([11])).rejects.toThrow(/budget/);
    expect(state.sent).toHaveLength(0);
    await pool.query("DELETE FROM assistant_usage WHERE costUsd = 60");
  });

  it("asks once more when the model answers in text instead of calling report_findings, and meters both calls", async () => {
    await pool.query("DELETE FROM assistant_usage");
    state.answers.push(
      {
        content: [{ type: "text", text: "Here is my review of the sheets…" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 20_000, output_tokens: 300 },
        model: "claude-sonnet-5-5",
      },
      toolAnswer([finding()])
    );
    const r = await review([12]);
    expect(state.sent).toHaveLength(2);
    const second = state.sent[1];
    expect(second.tool_choice).toBeUndefined();
    expect(second.messages.map((m: any) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(second.messages[1].content[0].text).toContain("my review");
    expect(second.messages[2].content).toMatch(/report_findings/);
    expect(r.findings.map(f => f.severity)).toEqual(["major"]);
    const [[usage]] = (await pool.query(
      "SELECT COUNT(*) n, SUM(costUsd) c FROM assistant_usage"
    )) as any;
    expect(usage.n).toBe(2);
    expect(Number(usage.c)).toBeCloseTo(r.costUsd, 1);
  });

  it("gives up after the second text-only answer with a readable error", async () => {
    const text = (t: string) => ({
      content: [{ type: "text", text: t }],
      stop_reason: "end_turn",
      usage: { input_tokens: 100, output_tokens: 10 },
      model: "claude-sonnet-5-5",
    });
    state.answers.push(text("first"), text("I cannot read these sheets."));
    await expect(review([12])).rejects.toThrow(
      /without findings\. I cannot read these sheets/
    );
    expect(state.sent).toHaveLength(2);
  });

  it("answers at once with the review running, finishes it afterwards, and keeps a failure where the person can read it", async () => {
    // The live screen starts a review this way: the model call takes minutes, longer than a proxy will wait.
    let release!: () => void;
    const held = new Promise<void>(r => (release = r));
    const slow = (async (u: unknown, init: any) => {
      await held;
      return fetchImpl(u as never, init);
    }) as unknown as typeof fetch;
    state.answers.push(toolAnswer([finding()]));
    const started = await runDrawingReview(
      nick,
      { projectId: 1, sheetIds: [11, 12], stage: "fabrication", visual: true },
      { fetchImpl: slow, config, wait: false }
    );
    expect(started).toMatchObject({ status: "running", findings: [] });
    expect((await getReview(nick, started.id)).status).toBe("running");
    release();
    await flushDrawingReviews();
    const done = await getReview(nick, started.id);
    expect(done.status).toBe("done");
    expect(done.findings).toHaveLength(1);
    expect(done.costUsd).toBeGreaterThan(0);

    // The provider never answers in time: the review is marked failed with words, not left running.
    const timesOut = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    const second = await runDrawingReview(
      nick,
      { projectId: 1, sheetIds: [11, 12], stage: "fabrication", visual: true },
      { fetchImpl: timesOut, config, wait: false }
    );
    await flushDrawingReviews();
    const failed = await getReview(nick, second.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatch(/longer than 10 minutes/);
    expect(failed.findings).toEqual([]);

    // Left "running" by a restart: shown as interrupted once no review could still be going.
    await pool.query(
      "UPDATE drawing_reviews SET status = 'running', error = NULL, createdAt = ? WHERE id = ?",
      [new Date(Date.now() - REVIEW_STALE_MS - 60_000), second.id]
    );
    expect(await getReview(nick, second.id)).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/interrupted/),
    });
  });

  it("deleting a review keeps the RFIs it drafted", async () => {
    const api = appRouter.createCaller(nick);
    const reviews = await api.assistant.review.list({ projectId: 1 });
    for (const r of reviews) await api.assistant.review.remove({ id: r.id });
    expect(await api.assistant.review.list({ projectId: 1 })).toEqual([]);
    const rfis = await api.wf.list({ appKey: "rfi", projectId: 1 });
    expect(rfis.items.map(i => i.label)).toEqual(["RFI-001"]);
  });
});
