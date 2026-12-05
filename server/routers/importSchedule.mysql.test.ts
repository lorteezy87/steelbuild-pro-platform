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

const state = vi.hoisted(() => ({ readOnly: false }));
vi.mock("../services/calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/calendars")>()),
  orgToday: async () => "2026-01-05",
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
import { tasksRouter } from "./tasks";
import { parseMsProject } from "../../shared/scheduleExchange";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("schedule import against real MySQL", () => {
  const name = `keystone_import_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = tasksRouter.createCaller({
    user: {
      id: 7,
      name: "Nick",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);
  const rows = async () =>
    (
      (await pool.query(
        "SELECT id, parentId, name, kind, durationDays, wbs, startDate, finishDate, constraintType, percentComplete FROM tasks WHERE projectId = 1 ORDER BY wbs"
      )) as any
    )[0] as any[];
  const day = (v: unknown) => String(v).slice(0, 10);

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
      .sort()) {
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    }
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
    for (const table of [
      "task_gates",
      "readiness_records",
      "task_dependencies",
      "tasks",
      // Written as the tests run; under the job since 0039.
      "activities",
      "project_snapshots",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state,startDate) VALUES(1,1,'26-006','Harbor','active','2026-01-05')"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,name,kind,durationDays,sortOrder) VALUES(11,1,'Existing work','task',3,10)"
    );
  });

  const t = (uid: number, nm: string, level: number, extra = "") =>
    `<Task><UID>${uid}</UID><Name>${nm}</Name><OutlineLevel>${level}</OutlineLevel>${extra}</Task>`;
  const link = (uid: number, type = 1, lag = 0) =>
    `<PredecessorLink><PredecessorUID>${uid}</PredecessorUID><Type>${type}</Type><LinkLag>${lag}</LinkLag></PredecessorLink>`;
  const xml = `<Project><Title>Stair 2</Title><Tasks>${t(0, "root", 0)}${t(1, "Stair 2", 1)}${t(2, "Detailing", 2, "<Duration>PT40H0M0S</Duration><PercentComplete>50</PercentComplete>")}${t(3, "Approved", 2, `<Milestone>1</Milestone><Duration>PT0H0M0S</Duration>${link(2)}`)}${t(4, "Fabricate", 2, `<Duration>PT80H0M0S</Duration>${link(3, 1, 9600)}`)}${t(5, "Erect", 1, `<Duration>PT24H0M0S</Duration>${link(4)}`)}</Tasks></Project>`;

  it("adds the file under one new summary row, scheduled from its links, and leaves existing tasks alone", async () => {
    const file = parseMsProject(xml);
    const made = await api.importSchedule({
      projectId: 1,
      name: file.name,
      tasks: file.tasks,
      links: file.links,
    });
    expect(made).toMatchObject({ tasks: 5, links: 3 });
    const got = await rows();
    expect(
      got.map(r => [r.wbs, r.name, r.kind, Number(r.durationDays)])
    ).toEqual([
      ["1", "Existing work", "task", 3],
      ["2", "Imported: Stair 2", "task", expect.any(Number)],
      ["2.1", "Stair 2", "task", expect.any(Number)],
      ["2.1.1", "Detailing", "task", 5],
      ["2.1.2", "Approved", "milestone", 0],
      ["2.1.3", "Fabricate", "task", 10],
      ["2.2", "Erect", "task", 3],
    ]);
    const by = Object.fromEntries(got.map(r => [r.name, r]));
    expect(by["Imported: Stair 2"].id).toBe(made.summaryId);
    expect(Number(by.Detailing.percentComplete)).toBe(50);
    // Mon 1/5 start: detailing 1/5 to 1/9; approved on its finish; fabricate after a 2 work day lag; erect after that.
    expect([day(by.Detailing.startDate), day(by.Detailing.finishDate)]).toEqual(
      ["2026-01-05", "2026-01-09"]
    );
    expect(day(by.Fabricate.startDate) > day(by.Approved.finishDate)).toBe(
      true
    );
    expect(day(by.Erect.startDate) > day(by.Fabricate.finishDate)).toBe(true);
    expect(day(by["Imported: Stair 2"].finishDate)).toBe(
      day(by.Erect.finishDate)
    );
    expect([
      day(by["Existing work"].startDate),
      day(by["Existing work"].finishDate),
    ]).toEqual(["2026-01-05", "2026-01-07"]);

    // Undo: deleting the summary row removes everything that came in.
    await api.delete({ id: made.summaryId });
    expect((await rows()).map(r => r.name)).toEqual(["Existing work"]);
    expect(
      (
        (await pool.query("SELECT COUNT(*) n FROM task_dependencies")) as any
      )[0][0].n
    ).toBe(0);
  });

  it("refuses bad files whole, and read-only users", async () => {
    const base = {
      key: "a",
      parentKey: null,
      name: "A",
      kind: "task" as const,
      durationDays: 1,
      constraintType: "asap" as const,
      constraintDate: null,
      percentComplete: 0,
    };
    const call = (
      tasks: (typeof base)[],
      links: { from: string; to: string; type: "FS"; lagDays: number }[] = []
    ) => api.importSchedule({ projectId: 1, name: "x", tasks, links });
    await expect(call([base, { ...base }])).rejects.toThrow(/same task twice/);
    await expect(
      call([
        { ...base, parentKey: "b" },
        { ...base, key: "b" },
      ])
    ).rejects.toThrow(/before the summary row/);
    await expect(
      call([base], [{ from: "a", to: "zz", type: "FS", lagDays: 0 }])
    ).rejects.toThrow(/not in the file/);
    await expect(
      call(
        [base, { ...base, key: "b", parentKey: "a" }, { ...base, key: "c" }],
        [{ from: "a", to: "c", type: "FS", lagDays: 0 }]
      )
    ).rejects.toThrow(/summary tasks/);
    await expect(
      call(
        [base, { ...base, key: "b" }],
        [
          { from: "a", to: "b", type: "FS", lagDays: 0 },
          { from: "b", to: "a", type: "FS", lagDays: 0 },
        ]
      )
    ).rejects.toThrow(/loop/);
    state.readOnly = true;
    await expect(call([base])).rejects.toThrow(/Missing privilege/);
    expect((await rows()).map(r => r.name)).toEqual(["Existing work"]);
  });
});
