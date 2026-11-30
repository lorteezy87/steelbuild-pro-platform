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
import { readFileSync, readdirSync } from "node:fs";
import { RELEASE_GATE_KEYS, defaultGates } from "@shared/release";

// No database mock: DATABASE_URL is pointed at a fresh, named test database before anything connects.
const state = vi.hoisted(() => ({ readOnly: false }));
vi.mock("../services/calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/calendars")>()),
  orgToday: async () => "2026-12-01",
}));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    requireJobModule: async (
      _ctx: unknown,
      _projectId: number,
      privilege?: string
    ) => {
      if (privilege && state.readOnly)
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Missing privilege: ${privilege}`,
        });
      return {};
    },
  };
});
import { releaseRouter } from "./release";

const url = process.env.POSTING_TEST_MYSQL;
const allReady = () =>
  Object.fromEntries(RELEASE_GATE_KEYS.map(k => [k, "ready"])) as ReturnType<
    typeof defaultGates
  >;
const values = (over: Record<string, unknown> = {}) => ({
  gates: defaultGates(),
  reviewDate: "2026-12-01",
  blockerOwner: null,
  nextAction: null,
  actionDue: null,
  reference: null,
  ...over,
});

(url ? describe : describe.skip)("release readiness against real MySQL", () => {
  const name = `keystone_release_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = releaseRouter.createCaller({
    user: {
      id: 7,
      name: "Nick Lortz",
      email: "nick@example.test",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);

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
    process.env.DATABASE_URL = uri.toString();
    await (await import("../db")).db();
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort())
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    state.readOnly = false;
    for (const table of ["sequence_releases", "tasks", "projects"])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state,startDate) VALUES(1,1,'25-014','Madison','active','2026-12-01'),(2,1,'26-006','Harbor','active','2026-12-01')"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,name,kind,durationDays,sortOrder) VALUES(10,1,'SEQ 1 Bldg C columns','sequence',5,10),(11,1,'SEQ 2 Bldg C roof','sequence',5,20),(12,1,'Erect columns','task',2,30),(20,2,'SEQ 1 Stair 2','sequence',3,10)"
    );
  });

  it("lists every sequence on the job, reviewed or not, and nothing from another job", async () => {
    const list = await api.list({ projectId: 1 });
    expect(list.today).toBe("2026-12-01");
    expect(list.sequences.map(s => s.sequence.name)).toEqual([
      "SEQ 1 Bldg C columns",
      "SEQ 2 Bldg C roof",
    ]);
    expect(list.sequences.every(s => s.record === null)).toBe(true);
    expect(list.orphans).toEqual([]);
  });

  it("saves a checklist, works out open gates, result and record check", async () => {
    const { id } = await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values(),
    });
    let record = (await api.list({ projectId: 1 })).sequences[0].record!;
    expect(record).toMatchObject({
      id,
      label: `RDY-${String(id).padStart(4, "0")}`,
      openGates: 9,
      result: "blocked",
      problems: ["Blocked with no next action"],
    });
    // Saving again changes the same record: one per sequence.
    await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({
        gates: { ...allReady(), steel: "not_ready", survey: "not_required" },
        blockerOwner: "Fabricator",
        nextAction: "Confirm load 004 ship date",
        actionDue: "2026-11-28",
      }),
    });
    const [[count]] = (await pool.query(
      "SELECT COUNT(*) AS n FROM sequence_releases"
    )) as any;
    expect(count.n).toBe(1);
    record = (await api.list({ projectId: 1 })).sequences[0].record!;
    expect(record).toMatchObject({
      openGates: 1,
      result: "blocked",
      problems: ["Action is past due"],
      blockerOwner: "Fabricator",
    });
  });

  it("refuses a release while a gate is open, then records who and when from the session", async () => {
    const { id } = await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({ gates: { ...allReady(), crane: "not_ready" } }),
    });
    await expect(api.release({ id })).rejects.toThrow(
      /1 gate is still not ready/
    );
    await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({ gates: allReady(), reference: "Pre-task meeting 12/1" }),
    });
    expect((await api.list({ projectId: 1 })).sequences[0].record!.result).toBe(
      "ready"
    );
    await api.release({ id });
    const record = (await api.list({ projectId: 1 })).sequences[0].record!;
    expect(record).toMatchObject({
      result: "released",
      released: true,
      releasedBy: "Nick Lortz",
      releaseDate: "2026-12-01",
      reference: "Pre-task meeting 12/1",
      problems: [],
    });
  });

  it("locks the gates of a released sequence until the release is withdrawn", async () => {
    const { id } = await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({ gates: allReady() }),
    });
    await api.release({ id });
    await expect(
      api.save({
        projectId: 1,
        sequenceTaskId: 10,
        values: values({ gates: { ...allReady(), access: "not_ready" } }),
      })
    ).rejects.toThrow(/Withdraw the release/);
    // Notes can still be added to a released record.
    await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({ gates: allReady(), reference: "Signed JHA on file" }),
    });
    await api.withdraw({ id });
    const record = (await api.list({ projectId: 1 })).sequences[0].record!;
    expect(record).toMatchObject({
      released: false,
      releasedBy: null,
      releaseDate: null,
      result: "ready",
      reference: "Signed JHA on file",
    });
    await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({
        gates: { ...allReady(), access: "not_ready" },
        nextAction: "Clear laydown",
      }),
    });
    expect((await api.list({ projectId: 1 })).sequences[0].record!.result).toBe(
      "blocked"
    );
  });

  it("only takes a sequence of this job: not a task, not another job's sequence", async () => {
    await expect(
      api.save({ projectId: 1, sequenceTaskId: 12, values: values() })
    ).rejects.toThrow(/not found/i);
    await expect(
      api.save({ projectId: 1, sequenceTaskId: 20, values: values() })
    ).rejects.toThrow(/not found/i);
    await expect(
      api.save({ projectId: 1, sequenceTaskId: 999, values: values() })
    ).rejects.toThrow(/not found/i);
  });

  it("needs the right to edit tasks to change, release, withdraw or remove; reading does not", async () => {
    const { id } = await api.save({
      projectId: 1,
      sequenceTaskId: 10,
      values: values({ gates: allReady() }),
    });
    state.readOnly = true;
    expect((await api.list({ projectId: 1 })).sequences).toHaveLength(2);
    for (const attempt of [
      () => api.save({ projectId: 1, sequenceTaskId: 10, values: values() }),
      () => api.release({ id }),
      () => api.withdraw({ id }),
      () => api.remove({ id }),
    ])
      await expect(attempt()).rejects.toThrow(/Missing privilege/);
  });

  it("removes a checklist with its sequence (foreign key), and with its job", async () => {
    await api.save({ projectId: 1, sequenceTaskId: 11, values: values() });
    await api.save({ projectId: 2, sequenceTaskId: 20, values: values() });
    await pool.query("DELETE FROM tasks WHERE id = 11");
    const count = async () =>
      (
        (await pool.query("SELECT COUNT(*) AS n FROM sequence_releases")) as any
      )[0][0].n;
    expect(await count()).toBe(1);
    await pool.query("DELETE FROM tasks WHERE projectId = 2");
    await pool.query("DELETE FROM projects WHERE id = 2");
    expect(await count()).toBe(0);
    // The database refuses a checklist that points at nothing.
    await expect(
      pool.query(
        "INSERT INTO sequence_releases(projectId, sequenceTaskId, gates) VALUES(1, 999, '{}')"
      )
    ).rejects.toThrow(/foreign key constraint/i);
  });

  it("shows a checklist whose sequence was turned into a plain task so it can be removed", async () => {
    const { id } = await api.save({
      projectId: 1,
      sequenceTaskId: 11,
      values: values({ nextAction: "x" }),
    });
    await pool.query("UPDATE tasks SET kind = 'task' WHERE id = 11");
    const list = await api.list({ projectId: 1 });
    expect(list.sequences).toHaveLength(1);
    expect(list.orphans).toHaveLength(1);
    expect(list.orphans[0].problems).toContain("The sequence no longer exists");
    await expect(api.release({ id })).rejects.toThrow(/not found/i);
    await api.remove({ id });
    expect((await api.list({ projectId: 1 })).orphans).toEqual([]);
  });
});
