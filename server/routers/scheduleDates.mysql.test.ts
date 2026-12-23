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
(url ? describe : describe.skip)(
  "schedule date entry against real MySQL",
  () => {
    const name = `keystone_dates_test_${Date.now()}`;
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
          "SELECT startDate s, finishDate f, driver, datesTbd tbd, isCritical crit, totalFloat fl, constraintType ct, constraintDate cd, actualStart a, actualFinish af, status st, durationDays d, kind FROM tasks WHERE id = ?",
          [id]
        )) as any
      )[0][0];
      return {
        ...r,
        s: r.s && String(r.s).slice(0, 10),
        f: r.f && String(r.f).slice(0, 10),
        cd: r.cd && String(r.cd).slice(0, 10),
        a: r.a && String(r.a).slice(0, 10),
        af: r.af && String(r.af).slice(0, 10),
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
    });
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
      // Today and the job start are Mon 2026-01-05. Summary 10 holds 11 and 12; 20 follows 11; 30 stands alone and sets the job finish.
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

    it("a plain start sent for an unlinked task moves it, and so does a plain finish", async () => {
      await api.update({ id: 30, startDate: "2026-02-02" });
      expect(await row(30)).toMatchObject({
        s: "2026-02-02",
        f: "2026-02-04",
        ct: "snet",
      });
      await api.update({ id: 30, finishDate: "2026-02-06" });
      expect(await row(30)).toMatchObject({
        s: "2026-02-02",
        f: "2026-02-06",
        d: 5,
      });
      await api.update({ id: 30, startDate: null });
      expect(await row(30)).toMatchObject({ s: "2026-01-05", ct: "asap" });
    });
    it("a start before the job start holds, typed, dragged or on a new task", async () => {
      await api.update({ id: 30, startDate: "2025-12-15" });
      expect(await row(30)).toMatchObject({ s: "2025-12-15", ct: "mso" });
      await api.moveDates({ id: 30, startDate: "2025-12-22" });
      expect(await row(30)).toMatchObject({ s: "2025-12-22", ct: "mso" });
      await api.moveDates({ id: 30, startDate: "2026-01-12" });
      expect(await row(30)).toMatchObject({ s: "2026-01-12", ct: "snet" });
      const { id } = await api.create({
        projectId: 1,
        name: "Contract",
        startDate: "2025-12-15",
      });
      expect(await row(id)).toMatchObject({ s: "2025-12-15", ct: "mso" });
    });
    it("links still hold a linked task", async () => {
      await api.update({ id: 20, startDate: "2025-12-15" });
      expect(await row(20)).toMatchObject({ s: "2026-01-12", ct: "snet" });
    });
    it("progress set back to 0% frees the task to move again", async () => {
      await api.update({ id: 30, percentComplete: 50 });
      expect(await row(30)).toMatchObject({
        a: "2026-01-05",
        st: "in_progress",
      });
      await api.update({ id: 30, percentComplete: 0 });
      expect(await row(30)).toMatchObject({ a: null, st: "not_started" });
      await api.update({ id: 30, startDate: "2026-02-02" });
      expect(await row(30)).toMatchObject({ s: "2026-02-02" });
      // One left over from before this rule existed.
      await pool.query("UPDATE tasks SET actualStart='2026-01-05' WHERE id=30");
      await api.update({ id: 30, startDate: "2026-02-09" });
      expect(await row(30)).toMatchObject({ s: "2026-02-09", a: null });
    });
    it("a finished task takes corrected dates, and none in the future", async () => {
      await api.update({ id: 30, percentComplete: 100 });
      await api.update({ id: 30, startDate: "2025-12-29" });
      await api.update({ id: 30, finishDate: "2026-01-02" });
      expect(await row(30)).toMatchObject({
        s: "2025-12-29",
        f: "2026-01-02",
        af: "2026-01-02",
      });
      await expect(
        api.update({ id: 30, finishDate: "2026-02-02" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
    it("stretching a bar changes its days without pinning its start", async () => {
      await api.moveDates({ id: 20, startDate: "2026-01-12", durationDays: 4 });
      expect(await row(20)).toMatchObject({ d: 4, ct: "asap", cd: null });
    });
    it("dragging a TBD task schedules it, and a summary row refuses typed dates", async () => {
      await api.update({ id: 30, datesTbd: true });
      await api.moveDates({ id: 30, startDate: "2026-02-02" });
      expect(await row(30)).toMatchObject({ s: "2026-02-02", tbd: 0 });
      await expect(
        api.update({ id: 10, startDate: "2026-02-02" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
    it("a milestone that gains a subtask becomes a task, so the rollup counts what is under it", async () => {
      await api.update({ id: 20, kind: "milestone" });
      await api.bulkMove({ projectId: 1, ids: [30], parentId: 20 });
      expect(await row(20)).toMatchObject({ kind: "task", d: 3 });
    });
  }
);
