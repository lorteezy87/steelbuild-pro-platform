import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import {
  readFileSync,
  readdirSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";

const state = vi.hoisted(() => ({
  database: null as any,
  authorize: vi.fn(async (..._args: any[]) => {}),
  upload: vi.fn(async (key: string, _bytes: Buffer, _mime: string) => ({
    key,
    url: `/test/${key}`,
  })),
  recompute: vi.fn(async () => ({})),
}));
vi.mock("../storage", () => ({ storagePut: state.upload }));
vi.mock("../db", () => ({ db: async () => state.database }));
vi.mock("../bootstrap", () => ({
  ensureBootstrap: async () => {},
  getSetting: async () => ({}),
}));
vi.mock("../security/guard", () => ({
  requireJobModule: state.authorize,
  hasPriv: async () => true,
  resetSec: () => {},
  sec: async () => ({}),
  hasJobModuleAccess: () => true,
}));
vi.mock("../services/events", () => ({
  emit: async () => {},
  notify: async () => {},
  logActivity: async () => {},
}));
vi.mock("../services/recompute", () => ({
  recomputeProject: state.recompute,
  recomputeWithDownstream: state.recompute,
}));
vi.mock("../services/productionCatalog", () => ({
  productionCatalog: async () =>
    new Map([
      [
        "test-piece",
        {
          key: "test-piece",
          fingerprint: "test-fingerprint",
          name: "Synthetic piece",
          scope: "fixture",
          estimated: false,
          sourceStale: false,
          imported: { weightLb: 8 },
        },
      ],
    ]),
}));
import { dailyReportsRouter } from "../routers/dailyReports";
import { tasksRouter } from "../routers/tasks";
import { productionRouter } from "../routers/production";

// Opt-in only. Creates a fresh named database, never uses DATABASE_URL or existing tables.
const url = process.env.POSTING_TEST_MYSQL;
const suite = url ? describe : describe.skip;
suite("daily posting real MySQL transactions", () => {
  let pool: Pool;
  let admin: Pool;
  const name = `keystone_posting_test_${Date.now()}`;
  const raw = dailyReportsRouter.createCaller({
    user: { id: 1, isActive: true, accessType: "full" },
    req: {},
    res: {},
  } as any);
  const rows = async (sql: string) => (await pool.query(sql))[0] as any[];
  /** The revision on the server now: these tests act as a person who just opened the report. */
  const seen = async (id: number) =>
    (
      (
        await pool.query("SELECT revision FROM daily_reports WHERE id=?", [id])
      )[0] as any[]
    )[0]?.revision ?? 1;
  const stamped = {
    submit: async (i: { id: number }) =>
      raw.submit({ expectedRevision: await seen(i.id), ...i }),
    approve: async (i: { id: number; requestId?: string }) =>
      raw.approve({ expectedRevision: await seen(i.id), ...i }),
    reject: async (i: { id: number; reason: string }) =>
      raw.reject({ expectedRevision: await seen(i.id), ...i }),
    reopen: async (i: { id: number; requestId?: string }) =>
      raw.reopen({ expectedRevision: await seen(i.id), ...i }),
    remove: async (i: { id: number }) =>
      raw.remove({ expectedRevision: await seen(i.id), ...i }),
  };
  // The tRPC caller is a proxy, so it is wrapped rather than spread.
  const caller = new Proxy(raw, {
    get: (target, key) =>
      key in stamped
        ? stamped[key as keyof typeof stamped]
        : Reflect.get(target, key),
  }) as typeof raw & typeof stamped;
  beforeAll(async () => {
    admin = createPool(url!);
    await admin.query(`CREATE DATABASE \`${name}\``);
    const connection = new URL(url!);
    connection.pathname = `/${name}`;
    pool = createPool({ uri: connection.toString(), connectionLimit: 8 });
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort()) {
      for (const statement of readFileSync(`drizzle/${file}`, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    }
    state.database = drizzle(pool);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE \`${name}\``);
      await admin.end();
    }
  });
  beforeEach(async () => {
    state.authorize.mockReset().mockResolvedValue(undefined);
    state.upload.mockClear();
    // A reversal names the posting it reverses, so postings go newest first.
    await pool.query("DELETE FROM daily_report_postings ORDER BY id DESC");
    for (const table of [
      "offline_operation_receipts",
      "daily_report_progress",
      "production_events",
      "document_versions",
      "documents",
      "time_entries",
      "daily_report_crew",
      "daily_report_equipment",
      "daily_reports",
      "tasks",
      "users",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO users (id,openId,costRate,billRate) VALUES (1,'test',20,40)"
    );
    await pool.query(
      "INSERT INTO projects (id,workspaceId,code,name) VALUES (1,1,'TEST','Test')"
    );
    await pool.query(
      "INSERT INTO tasks (id,projectId,name,kind,plannedTons) VALUES (1,1,'Sequence','sequence',10)"
    );
    await pool.query(
      "INSERT INTO daily_reports (id,projectId,reportDate,status) VALUES (1,1,'2026-11-10','submitted')"
    );
    await pool.query(
      "INSERT INTO daily_report_crew (reportId,userId,taskId,stHours,otHours) VALUES (1,1,1,8,2)"
    );
    await pool.query(
      "INSERT INTO daily_report_progress (reportId,projectId,taskId,reportDate,tons,pieces) VALUES (1,1,1,'2026-11-10',3,5),(1,1,1,'2026-11-10',2,3)"
    );
  });
  it("preserves subcent tonnage through approval and reversal", async () => {
    await pool.query("DELETE FROM daily_report_progress");
    await pool.query(
      "INSERT INTO daily_report_progress (reportId,projectId,taskId,reportDate,tons,pieces) VALUES (1,1,1,'2026-11-10',0.004,1)"
    );
    await caller.approve({ id: 1 });
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0.004
    );
    await caller.reopen({ id: 1 });
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0
    );
    await pool.query("DELETE FROM daily_report_progress");
    for (let i = 0; i < 100; i++)
      await pool.query(
        "INSERT INTO daily_report_progress (reportId,projectId,taskId,reportDate,tons,pieces) VALUES (1,1,1,'2026-11-10',0.004,1)"
      );
    await caller.submit({ id: 1 });
    await caller.approve({ id: 1 });
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0.4
    );
    await caller.reopen({ id: 1 });
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0
    );
  });
  it("refuses saving progress to a summary and refuses approving legacy summary progress", async () => {
    await pool.query(
      "INSERT INTO tasks (id,projectId,parentId,name) VALUES (2,1,1,'Child')"
    );
    await expect(caller.approve({ id: 1 })).rejects.toThrow(/leaf/);
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    await expect(
      caller.save({
        id: 1,
        projectId: 1,
        reportDate: "2026-11-10",
        expectedRevision: 1,
        operationId: randomUUID(),
        crew: [],
        equipment: [],
        progress: [{ taskId: 1, tons: 1, pieces: 1 }],
      })
    ).rejects.toThrow(/leaf/);
    expect(
      (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0].revision
    ).toBe(1);
  });
  it("refuses orphan or foreign crew tasks before committing an offline draft", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const input = {
      id: 1,
      projectId: 1,
      reportDate: "2026-11-10",
      expectedRevision: 1,
      operationId: randomUUID(),
      crew: [{ userId: 1, taskId: 999, stHours: 1, otHours: 0 }],
      equipment: [],
      progress: [],
    };
    await expect(caller.save(input)).rejects.toThrow(/task/i);
    expect(
      (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0].revision
    ).toBe(1);
  });
  it("protects no-crew production from task deletion and summary conversion until reopened and voided, and keeps the task of a voided record", async () => {
    const context = {
      user: { id: 1, isActive: true, accessType: "full" },
      req: {},
      res: {},
    } as any;
    const taskApi = tasksRouter.createCaller(context);
    const productionApi = productionRouter.createCaller(context);
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    await pool.query("DELETE FROM daily_report_crew");
    await pool.query("DELETE FROM daily_report_progress");
    await pool.query(
      "INSERT INTO tasks (id,projectId,name,sortOrder) VALUES (2,1,'Sibling',10)"
    );
    const capture = await productionApi.capture({
      projectId: 1,
      reportId: 1,
      taskId: 1,
      workDate: "2026-11-10",
      expectedRevision: 1,
      requestId: randomUUID(),
      pieces: [{ key: "test-piece", fingerprint: "test-fingerprint" }],
    });
    await caller.submit({ id: 1 });
    await caller.approve({ id: 1 });
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    const blocked = /production contributions/;
    await expect(taskApi.delete({ id: 1 })).rejects.toThrow(blocked);
    await expect(taskApi.update({ id: 1, kind: "task" })).rejects.toThrow(
      blocked
    );
    await expect(taskApi.update({ id: 1, erectedTons: 99 })).rejects.toThrow(
      blocked
    );
    await expect(taskApi.update({ id: 1, erectedPieces: 99 })).rejects.toThrow(
      blocked
    );
    await taskApi.update({ id: 2, erectedTons: 2, erectedPieces: 3 });
    expect(
      (await rows("SELECT erectedTons,erectedPieces FROM tasks WHERE id=2"))[0]
    ).toEqual({ erectedTons: 2, erectedPieces: 3 });

    await expect(
      taskApi.create({ projectId: 1, parentId: 1, name: "Child" })
    ).rejects.toThrow(blocked);
    await expect(
      taskApi.move({ id: 2, parentId: 1, position: 0 })
    ).rejects.toThrow(blocked);
    await expect(taskApi.indent({ id: 2 })).rejects.toThrow(blocked);
    await expect(
      taskApi.bulkMove({ projectId: 1, ids: [2], parentId: 1 })
    ).rejects.toThrow(blocked);
    expect(await rows("SELECT id FROM tasks WHERE parentId=1")).toHaveLength(0);
    expect(
      (await rows("SELECT erectedTons,erectedPieces FROM tasks WHERE id=1"))[0]
    ).toEqual({ erectedTons: 0.004, erectedPieces: 1 });
    await caller.reopen({ id: 1 });
    await productionApi.void({
      projectId: 1,
      reportId: 1,
      eventId: capture.ids[0],
      expectedRevision: 5,
      reason: "Synthetic correction",
    });
    expect(
      (await rows("SELECT activePieceKey,status FROM production_events"))[0]
    ).toEqual({ activePieceKey: null, status: "void" });
    // The voided contribution is kept as a record and still names the task, so the task stays too.
    await expect(taskApi.delete({ id: 1 })).rejects.toThrow(
      "voided production contributions, which are kept as a record"
    );
    expect(await rows("SELECT id FROM tasks WHERE id=1")).toHaveLength(1);
    expect(await rows("SELECT id FROM production_events")).toHaveLength(1);
  });
  it("offline manual save preserves linked production and refuses date reassignment", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    await pool.query(
      "INSERT INTO production_events (id,projectId,reportId,taskId,requestId,pieceKey,activePieceKey,fingerprint,name,workDate,tons,pieces,sourceSnapshot,createdBy) VALUES (1,1,1,1,'synthetic','p1','p1','fixture','fixture','2026-11-10',0.004,1,'{}',1)"
    );
    await pool.query(
      "INSERT INTO daily_report_progress (reportId,projectId,taskId,reportDate,tons,pieces,productionEventId) VALUES (1,1,1,'2026-11-10',0.004,1,1)"
    );
    const base = {
      id: 1,
      projectId: 1,
      reportDate: "2026-11-10",
      crew: [],
      equipment: [],
      progress: [],
      operationId: randomUUID(),
      expectedRevision: 1,
    };
    const saved = await caller.save(base);
    expect(saved.revision).toBe(2);
    expect(
      await rows("SELECT productionEventId,tons FROM daily_report_progress")
    ).toEqual([{ productionEventId: 1, tons: 0.004 }]);
    await expect(
      caller.save({
        ...base,
        expectedRevision: 2,
        operationId: randomUUID(),
        reportDate: "2026-11-11",
      })
    ).rejects.toThrow(/Void linked/);
    await expect(caller.remove({ id: 1 })).rejects.toThrow(/Void linked/);
    await caller.submit({ id: 1 });
    await caller.approve({ id: 1 });
    expect(
      (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0].revision
    ).toBe(4);
    expect(
      (await rows("SELECT status FROM production_events WHERE id=1"))[0].status
    ).toBe("approved");
    await caller.reopen({ id: 1 });
    expect(
      (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0].revision
    ).toBe(5);
    expect(
      (await rows("SELECT status FROM production_events WHERE id=1"))[0].status
    ).toBe("draft");
    const [linkedBefore] = await rows(
      "SELECT id,productionEventId FROM daily_report_progress WHERE productionEventId=1"
    );
    expect(
      (await rows("SELECT erectedTons FROM tasks WHERE id=1"))[0].erectedTons
    ).toBe(0);
    await caller.submit({ id: 1 });
    await caller.approve({ id: 1 });
    expect(
      (
        await rows(
          "SELECT status,activePieceKey FROM production_events WHERE id=1"
        )
      )[0]
    ).toEqual({ status: "approved", activePieceKey: "p1" });
    expect(
      await rows(
        "SELECT id,productionEventId FROM daily_report_progress WHERE productionEventId=1"
      )
    ).toEqual([linkedBefore]);
    expect(
      (await rows("SELECT erectedTons FROM tasks WHERE id=1"))[0].erectedTons
    ).toBe(0.004);
  });
  it("offline conflicting writers allow exactly one revision advance", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const base = {
      id: 1,
      projectId: 1,
      reportDate: "2026-11-10",
      crew: [],
      equipment: [],
      progress: [],
      expectedRevision: 1,
    };
    const results = await Promise.allSettled([
      caller.save({
        ...base,
        operationId: randomUUID(),
        workPerformed: "first",
      }),
      caller.save({
        ...base,
        operationId: randomUUID(),
        workPerformed: "second",
      }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find(r => r.status === "rejected") as PromiseRejectedResult)
        .reason.code
    ).toBe("CONFLICT");
    expect(
      (await rows("SELECT revision FROM daily_reports WHERE id=1"))[0].revision
    ).toBe(2);
    expect(
      await rows("SELECT id FROM offline_operation_receipts")
    ).toHaveLength(1);
  });
  it("offline replay checks current permission and scopes operation IDs to the user", async () => {
    const input = {
      projectId: 1,
      reportDate: "2026-11-11",
      crew: [],
      equipment: [],
      progress: [],
      operationId: randomUUID(),
    };
    const first = await caller.save(input);
    state.authorize.mockRejectedValueOnce(
      new TRPCError({ code: "FORBIDDEN", message: "access revoked" })
    );
    await expect(caller.save(input)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const other = dailyReportsRouter.createCaller({
      user: { id: 2, isActive: true, accessType: "full" },
      req: {},
      res: {},
    } as any);
    const second = await other.save(input);
    expect(second.id).not.toBe(first.id);
    expect(
      await rows("SELECT id FROM offline_operation_receipts")
    ).toHaveLength(2);
  });
  it("offline failed writes roll back the operation reservation and can retry", async () => {
    const input = {
      projectId: 1,
      reportDate: "2026-11-11",
      crew: [{ userId: 1, taskId: 1, stHours: 1, otHours: 0 }],
      equipment: [],
      progress: [],
      operationId: randomUUID(),
    };
    await pool.query(
      "CREATE TRIGGER fail_offline_crew BEFORE INSERT ON daily_report_crew FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected failure'"
    );
    try {
      await expect(caller.save(input)).rejects.toThrow();
    } finally {
      await pool.query("DROP TRIGGER fail_offline_crew");
    }
    expect(
      await rows("SELECT id FROM offline_operation_receipts")
    ).toHaveLength(0);
    expect(
      await rows("SELECT id FROM daily_reports WHERE reportDate='2026-11-11'")
    ).toHaveLength(0);
    expect(await caller.save(input)).toMatchObject({ revision: 1 });
  });
  it("offline photo retries attach exactly one document and verify immutable content", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const base64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aIl8AAAAASUVORK5CYII=";
    const sha256 = createHash("sha256")
      .update(Buffer.from(base64, "base64"))
      .digest("hex");
    const input = {
      projectId: 1,
      reportId: 1,
      operationId: randomUUID(),
      file: {
        fileName: "photo.png",
        mimeType: "image/png" as const,
        base64,
        sha256,
      },
    };
    const [first, second] = await Promise.all([
      caller.uploadPhoto(input),
      caller.uploadPhoto(input),
    ]);
    expect(first).toEqual(second);
    expect(state.upload).toHaveBeenCalledTimes(1);
    expect(await rows("SELECT id FROM documents")).toHaveLength(1);
    expect(await rows("SELECT id FROM document_versions")).toHaveLength(1);
    await expect(
      caller.uploadPhoto({
        ...input,
        file: { ...input.file, fileName: "changed.png" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      caller.uploadPhoto({
        ...input,
        operationId: randomUUID(),
        file: { ...input.file, sha256: "0".repeat(64) },
      })
    ).rejects.toThrow(/checksum/);
    state.authorize.mockRejectedValueOnce(new TRPCError({ code: "FORBIDDEN" }));
    await expect(caller.uploadPhoto(input)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
  it("stores a report photo's location, reference, note, time and position", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const photo = (details: object) =>
      caller.uploadPhoto({
        projectId: 1,
        reportId: 1,
        operationId: randomUUID(),
        details,
        file: {
          fileName: "photo.png",
          mimeType: "image/png" as const,
          base64: bytes.toString("base64"),
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
      });
    await photo({
      location: " Level 2, C/4 ",
      ref: "B214",
      note: "",
      takenAt: "2026-11-10T21:05:09.000Z",
      latitude: 33.4,
      longitude: -111.7,
    });
    // A camera clock that is far off, and half a position, are left out without refusing the photo.
    await photo({ takenAt: "1980-01-01T00:00:00.000Z", latitude: 33.4 });
    const saved = await rows(
      "SELECT category,photoLocation,photoRef,photoNote,takenAt IS NOT NULL AS timed,latitude,longitude FROM documents ORDER BY id"
    );
    expect(saved).toEqual([
      {
        category: "photos",
        photoLocation: "Level 2, C/4",
        photoRef: "B214",
        photoNote: null,
        timed: 1,
        latitude: 33.4,
        longitude: -111.7,
      },
      {
        category: "photos",
        photoLocation: null,
        photoRef: null,
        photoNote: null,
        timed: 0,
        latitude: null,
        longitude: null,
      },
    ]);
  });
  it("offline upload failure leaves no DB attachment and can retry its operation", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const input = {
      projectId: 1,
      reportId: 1,
      operationId: randomUUID(),
      file: {
        fileName: "photo.png",
        mimeType: "image/png" as const,
        base64: bytes.toString("base64"),
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
    };
    state.upload.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(caller.uploadPhoto(input)).rejects.toThrow(
      /storage unavailable/
    );
    expect(await rows("SELECT id FROM documents")).toHaveLength(0);
    expect(
      await rows("SELECT id FROM offline_operation_receipts")
    ).toHaveLength(0);
    await caller.uploadPhoto(input);
    expect(await rows("SELECT id FROM documents")).toHaveLength(1);
  });
  it("offline create retries return one report and stable revision", async () => {
    const input = {
      projectId: 1,
      reportDate: "2026-11-11",
      crew: [],
      equipment: [],
      progress: [],
      operationId: randomUUID(),
    };
    const results = await Promise.all([caller.save(input), caller.save(input)]);
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({ revision: 1 });
    expect(
      await rows("SELECT id FROM daily_reports WHERE reportDate='2026-11-11'")
    ).toHaveLength(1);
  });
  it("offline save rejects a stale revision and different payload reuse", async () => {
    await pool.query("UPDATE daily_reports SET status='draft' WHERE id=1");
    const input = {
      id: 1,
      projectId: 1,
      reportDate: "2026-11-10",
      crew: [],
      equipment: [],
      progress: [],
      operationId: randomUUID(),
      expectedRevision: 1,
    };
    await caller.save(input);
    await expect(
      caller.save({ ...input, operationId: randomUUID() })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      caller.save({ ...input, workPerformed: "changed" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("refuses any change to a report someone else changed since it was opened", async () => {
    const opened = await seen(1);
    // Reopened, edited and resubmitted by someone else while the approver had it open.
    await pool.query(
      "UPDATE daily_reports SET revision = revision + 3 WHERE id = 1"
    );
    for (const stale of [
      () => raw.approve({ id: 1, expectedRevision: opened }),
      () => raw.reject({ id: 1, reason: "x", expectedRevision: opened }),
    ])
      await expect(stale()).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringMatching(/changed after you opened it/),
      });
    // Nothing was posted from the unseen version.
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    expect((await rows("SELECT status FROM daily_reports"))[0].status).toBe(
      "submitted"
    );
    await expect(
      raw.approve({ id: 1, expectedRevision: opened + 3 })
    ).resolves.toEqual({ ok: true });
    // An online save without the revision it was based on is refused, not applied blind.
    await pool.query("UPDATE daily_reports SET status = 'draft' WHERE id = 1");
    await expect(
      raw.save({
        id: 1,
        projectId: 1,
        reportDate: "2026-11-10",
        crew: [],
        equipment: [],
        progress: [],
      })
    ).rejects.toThrow(/revision it was based on/);
  });
  it("acknowledges committed approval, retains failed projection, and drains a due keyed retry", async () => {
    state.recompute.mockRejectedValueOnce(new Error("projection unavailable"));
    const requestId = randomUUID();
    await expect(caller.approve({ id: 1, requestId })).resolves.toEqual({
      ok: true,
    });
    expect((await rows("SELECT status FROM daily_reports"))[0].status).toBe(
      "approved"
    );
    expect(
      (await rows("SELECT recomputedAt FROM daily_report_postings"))[0]
        .recomputedAt
    ).toBeNull();
    expect(
      (await rows("SELECT recomputeAttempts FROM daily_report_postings"))[0]
        .recomputeAttempts
    ).toBe(1);
    await pool.query(
      "UPDATE daily_report_postings SET recomputeNextAttemptAt=NULL"
    );
    await caller.approve({ id: 1, requestId });
    expect(
      (await rows("SELECT recomputedAt FROM daily_report_postings"))[0]
        .recomputedAt
    ).not.toBeNull();
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(2);
  });
  it("reopens a legacy approved report and refuses repeated unkeyed reopen", async () => {
    await caller.approve({ id: 1 });
    await pool.query("DELETE FROM daily_report_postings ORDER BY id DESC"); // synthetic pre-migration fixture
    await caller.reopen({ id: 1 });
    await expect(caller.reopen({ id: 1 })).rejects.toThrow();
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    const history = await rows("SELECT reversesId FROM daily_report_postings");
    expect(history).toEqual([{ reversesId: null }]);
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0
    );
  });
  it("rolls back approval on journal failure", async () => {
    await pool.query(
      "CREATE TRIGGER fail_approval BEFORE INSERT ON daily_report_postings FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected failure'"
    );
    try {
      await expect(caller.approve({ id: 1 })).rejects.toThrow();
    } finally {
      await pool.query("DROP TRIGGER fail_approval");
    }
    expect((await rows("SELECT status FROM daily_reports"))[0].status).toBe(
      "submitted"
    );
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      0
    );
  });
  it("runs the read-only reconciliation tool on a synthetic approved fixture", async () => {
    await caller.approve({ id: 1 });
    const temp = mkdtempSync(join(tmpdir(), "keystone-reconcile-"));
    const connection = new URL(url!);
    connection.pathname = `/${name}`;
    try {
      const output = join(temp, "synthetic.json");
      execFileSync(
        process.execPath,
        [
          "node_modules/tsx/dist/cli.mjs",
          "scripts/reconcile-daily-postings.ts",
          output,
        ],
        {
          env: { ...process.env, DATABASE_URL: connection.toString() },
          encoding: "utf8",
        }
      );
      const evidence = JSON.parse(readFileSync(output, "utf8"));
      expect(evidence.results.unexpectedTime).toEqual([]);
      expect(evidence.results.postingStateMismatch).toEqual([]);
      expect(evidence.results.sequenceDifferences).toEqual([]);
      if (process.env.POSTING_TEST_EVIDENCE)
        writeFileSync(
          process.env.POSTING_TEST_EVIDENCE,
          JSON.stringify(
            {
              fixture:
                "Synthetic disposable MySQL database only; no customer data",
              results: evidence.results,
            },
            null,
            2
          )
        );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
  it("posts twenty synthetic reports with concurrency five without duplicate quantities", async () => {
    for (let id = 2; id <= 21; id++) {
      await pool.query(
        "INSERT INTO daily_reports (id,projectId,reportDate,status) VALUES (?,1,'2026-11-10','submitted')",
        [id]
      );
      await pool.query(
        "INSERT INTO daily_report_crew (reportId,userId,taskId,stHours) VALUES (?,1,1,1)",
        [id]
      );
      await pool.query(
        "INSERT INTO daily_report_progress (reportId,projectId,taskId,reportDate,tons,pieces) VALUES (?,1,1,'2026-11-10',1,1)",
        [id]
      );
    }
    const started = performance.now();
    for (let first = 2; first <= 21; first += 5)
      await Promise.all(
        Array.from({ length: 5 }, (_, offset) =>
          caller.approve({ id: first + offset, requestId: randomUUID() })
        )
      );
    const durationMs = Math.round(performance.now() - started);
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(20);
    expect(
      (await rows("SELECT erectedTons,erectedPieces FROM tasks"))[0]
    ).toEqual({ erectedTons: 20, erectedPieces: 20 });
    expect(await rows("SELECT id FROM daily_report_postings")).toHaveLength(20);
    if (process.env.POSTING_TEST_LOAD_EVIDENCE)
      writeFileSync(
        process.env.POSTING_TEST_LOAD_EVIDENCE,
        JSON.stringify(
          {
            fixture: "Synthetic isolated MySQL only",
            reports: 20,
            concurrency: 5,
            durationMs,
            timeEntries: 20,
            erectedTons: 20,
            erectedPieces: 20,
            scope:
              "Actual router and MySQL posting; authorization, bootstrap, notifications, webhooks and recompute mocked. Not full application load or capacity proof.",
          },
          null,
          2
        )
      );
  });
  it("serializes competing approval and keeps exact time/progress once", async () => {
    const results = await Promise.allSettled([
      caller.approve({ id: 1 }),
      caller.approve({ id: 1 }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await rows("SELECT hours FROM time_entries ORDER BY hours")).toEqual(
      [{ hours: 2 }, { hours: 8 }]
    );
    expect(
      (await rows("SELECT erectedTons,erectedPieces FROM tasks"))[0]
    ).toEqual({ erectedTons: 5, erectedPieces: 8 });
    expect(await rows("SELECT id FROM daily_report_postings")).toHaveLength(1);
  });
  it("retries keyed requests across reopen without reposting; retains reversal history", async () => {
    const requestId = randomUUID();
    await Promise.all([
      caller.approve({ id: 1, requestId }),
      caller.approve({ id: 1, requestId }),
    ]);
    const reopenId = randomUUID();
    await Promise.all([
      caller.reopen({ id: 1, requestId: reopenId }),
      caller.reopen({ id: 1, requestId: reopenId }),
    ]);
    await caller.approve({ id: 1, requestId });
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(0);
    expect(
      (await rows("SELECT erectedTons,erectedPieces FROM tasks"))[0]
    ).toEqual({ erectedTons: 0, erectedPieces: 0 });
    const history = await rows(
      "SELECT * FROM daily_report_postings ORDER BY id"
    );
    expect(history).toHaveLength(2);
    expect(history[1].reversesId).toBe(history[0].id);
    const snapshot =
      typeof history[0].snapshot === "string"
        ? JSON.parse(history[0].snapshot)
        : history[0].snapshot;
    expect(snapshot.timeEntries).toHaveLength(2);
    await caller.submit({ id: 1 });
    await caller.approve({ id: 1, requestId: randomUUID() });
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(2);
  });
  it("rolls back reversal completely when the durable journal write fails", async () => {
    await caller.approve({ id: 1 });
    await pool.query(
      "CREATE TRIGGER fail_reversal BEFORE INSERT ON daily_report_postings FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected journal failure'"
    );
    try {
      await expect(caller.reopen({ id: 1 })).rejects.toThrow();
    } finally {
      await pool.query("DROP TRIGGER fail_reversal");
    }
    expect((await rows("SELECT status FROM daily_reports"))[0].status).toBe(
      "approved"
    );
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(2);
    expect((await rows("SELECT erectedTons FROM tasks"))[0].erectedTons).toBe(
      5
    );
    expect(
      (await rows("SELECT SUM(posted) AS posted FROM daily_report_progress"))[0]
        .posted
    ).toBe("2");
  });
  it("rejects reopen of invoiced hours without losing posted records", async () => {
    await caller.approve({ id: 1 });
    await pool.query("UPDATE time_entries SET state='invoiced'");
    await expect(caller.reopen({ id: 1 })).rejects.toThrow(/invoiced/);
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(2);
  });
  it("serializes approval against reject and save", async () => {
    await Promise.allSettled([
      caller.approve({ id: 1 }),
      caller.reject({ id: 1, reason: "fix" }),
    ]);
    const status = (await rows("SELECT status FROM daily_reports"))[0].status;
    expect(["approved", "rejected"]).toContain(status);
    expect(await rows("SELECT id FROM time_entries")).toHaveLength(
      status === "approved" ? 2 : 0
    );
    if (status === "approved")
      await expect(
        caller.save({
          id: 1,
          projectId: 1,
          reportDate: "2026-11-10",
          crew: [],
          equipment: [],
          progress: [],
        })
      ).rejects.toThrow();
  });
});
