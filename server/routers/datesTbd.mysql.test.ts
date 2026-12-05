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

vi.mock("../services/calendars", async importOriginal => ({
  ...(await importOriginal<typeof import("../services/calendars")>()),
  orgToday: async () => "2026-01-05",
}));
vi.mock("../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../security/guard")>()),
  requireJobModule: async () => ({}),
  hasPriv: async () => true,
  requirePriv: async () => undefined,
}));
import { tasksRouter } from "./tasks";
import { recomputeProject } from "../services/recompute";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("dates TBD against real MySQL", () => {
  const name = `keystone_tbd_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = tasksRouter.createCaller({
    user: {
      id: 7,
      name: "Nick",
      isActive: true,
      accessType: "full",
      role: "admin",
    },
  } as any);
  const row = async (id: number) => {
    const r = (
      (await pool.query(
        "SELECT startDate s, finishDate f, driver, datesTbd tbd, isCritical crit, totalFloat fl, constraintType ct FROM tasks WHERE id = ?",
        [id]
      )) as any
    )[0][0];
    return {
      ...r,
      s: r.s && String(r.s).slice(0, 10),
      f: r.f && String(r.f).slice(0, 10),
    };
  };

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
    // Mon 2026-01-05. Summary 10 holds 11 and 12; 20 follows 11; 30 stands alone and sets the job finish.
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state,startDate) VALUES(1,1,'25-014','Madison','active','2026-01-05')"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,parentId,name,kind,durationDays,sortOrder) VALUES(10,1,NULL,'Bldg E','task',1,10),(11,1,10,'Misc steel','task',5,10),(12,1,10,'Bracing','task',2,20),(20,1,NULL,'Inspection','task',1,20),(30,1,NULL,'Punch','task',3,30)"
    );
    await pool.query(
      "INSERT INTO task_dependencies(predecessorId,successorId,type,lagDays) VALUES(11,20,'FS',0)"
    );
    await recomputeProject(1);
  });

  it("a TBD task has no dates, holds nothing after it and leaves the rollups", async () => {
    expect(await row(20)).toMatchObject({
      s: "2026-01-12",
      driver: "pred:11:FS:0",
    });
    expect(await row(10)).toMatchObject({ s: "2026-01-05", f: "2026-01-09" });
    await api.update({ id: 11, datesTbd: true });
    expect(await row(11)).toMatchObject({
      s: null,
      f: null,
      driver: "tbd",
      tbd: 1,
      crit: 0,
      fl: null,
    });
    expect(await row(20)).toMatchObject({ s: "2026-01-05", driver: "start" });
    expect(await row(10)).toMatchObject({
      s: "2026-01-05",
      f: "2026-01-06",
      driver: null,
    });
    // Everything under the summary TBD: the summary is TBD too.
    await api.update({ id: 12, datesTbd: true });
    expect(await row(10)).toMatchObject({
      s: null,
      f: null,
      driver: "tbd",
      tbd: 0,
    });
    expect(await row(30)).toMatchObject({ s: "2026-01-05", f: "2026-01-07" });
  });

  it("typing a date, clearing TBD or recording progress puts it back on the schedule", async () => {
    await api.update({ id: 11, datesTbd: true });
    await api.update({
      id: 11,
      constraintType: "snet",
      constraintDate: "2026-01-12",
    });
    expect(await row(11)).toMatchObject({
      s: "2026-01-12",
      f: "2026-01-16",
      tbd: 0,
      driver: "snet",
    });
    expect(await row(20)).toMatchObject({
      s: "2026-01-19",
      driver: "pred:11:FS:0",
    });
    await api.update({ id: 12, datesTbd: true });
    await api.update({ id: 12, datesTbd: false });
    expect(await row(12)).toMatchObject({ s: "2026-01-05", tbd: 0 });
    await api.update({ id: 12, datesTbd: true });
    await api.update({ id: 12, percentComplete: 50 });
    expect(await row(12)).toMatchObject({ tbd: 0 });
    expect((await row(12)).s).not.toBeNull();
  });

  it("is refused on a started task and a summary row; a new task can be created TBD", async () => {
    await api.update({ id: 12, percentComplete: 25 });
    await expect(api.update({ id: 12, datesTbd: true })).rejects.toThrow(
      /has started/
    );
    await expect(api.update({ id: 10, datesTbd: true })).rejects.toThrow(
      /under this summary row/
    );
    const made = await api.create({
      projectId: 1,
      name: "Bldg E Phase 2",
      datesTbd: true,
    });
    expect(await row(made.id)).toMatchObject({
      s: null,
      f: null,
      driver: "tbd",
      tbd: 1,
    });
    const dated = await api.create({
      projectId: 1,
      name: "Dated",
      datesTbd: true,
      startDate: "2026-02-02",
    });
    expect(await row(dated.id)).toMatchObject({ s: "2026-02-02", tbd: 0 });
  });
});
