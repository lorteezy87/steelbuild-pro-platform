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
  orgToday: async () => "2026-12-01",
}));
import { projectsRouter } from "./projects";

const url = process.env.POSTING_TEST_MYSQL;

/**
 * Deleting a job removes everything under it in an order the foreign keys accept, and a job with
 * posted history is refused whole. Job 2 is there to show nothing else is touched.
 */
(url ? describe : describe.skip)("deleting a job against real MySQL", () => {
  const name = `keystone_jobdelete_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = projectsRouter.createCaller({
    user: {
      id: 1,
      name: "Admin",
      email: "admin@example.test",
      isActive: true,
      accessType: "full",
      role: "admin",
    },
    req: {},
  } as never);
  const count = async (table: string, where = "projectId=1") =>
    Number(
      (
        (await pool.query(
          `SELECT COUNT(*) n FROM ${table} WHERE ${where}`
        )) as unknown as [{ n: number }[]]
      )[0][0].n
    );
  const OWNED = [
    "tasks",
    "daily_reports",
    "time_entries",
    "expenses",
    "deliveries",
    "baselines",
    "sov_lines",
    "pay_apps",
    "sequence_releases",
    "daily_report_progress",
  ];

  beforeAll(async () => {
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
    process.env.DATABASE_URL = uri.toString();
    await (await import("../db")).db();
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort())
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    await pool.query(
      "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'job-delete-test','Admin','admin','full')"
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
    await pool.query("SET FOREIGN_KEY_CHECKS=0");
    for (const table of [
      ...OWNED,
      "daily_report_postings",
      "daily_report_crew",
      "daily_report_equipment",
      "task_dependencies",
      "task_assignments",
      "pay_app_lines",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query("SET FOREIGN_KEY_CHECKS=1");
    for (const job of [1, 2]) {
      const t = job * 10;
      await pool.query(
        "INSERT INTO projects(id,code,name,state) VALUES(?,?,?,'active')",
        [job, `J${job}`, `Job ${job}`]
      );
      await pool.query(
        "INSERT INTO tasks(id,projectId,parentId,name,kind,durationDays,sortOrder) VALUES(?,?,NULL,'Seq','sequence',5,10),(?,?,?,'Erect','task',3,20),(?,?,?,'Bolt','task',2,30)",
        [t, job, t + 1, job, t, t + 2, job, t]
      );
      await pool.query(
        "INSERT INTO task_dependencies(predecessorId,successorId,type,lagDays) VALUES(?,?,'FS',0)",
        [t + 1, t + 2]
      );
      await pool.query(
        "INSERT INTO task_assignments(taskId,userId,allocationPct) VALUES(?,1,100)",
        [t + 1]
      );
      await pool.query(
        "INSERT INTO time_entries(projectId,taskId,userId,entryDate,hours) VALUES(?,?,1,'2026-11-10',8)",
        [job, t + 1]
      );
      await pool.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(?,?,'2026-11-10','draft')",
        [job, job]
      );
      await pool.query(
        "INSERT INTO daily_report_crew(reportId,userId,taskId,stHours,otHours) VALUES(?,1,?,8,0)",
        [job, t + 1]
      );
      await pool.query(
        "INSERT INTO daily_report_progress(reportId,projectId,taskId,reportDate,tons,pieces) VALUES(?,?,?,'2026-11-10',1,2)",
        [job, job, t + 1]
      );
      await pool.query(
        "INSERT INTO deliveries(projectId,sequenceTaskId,loadNumber) VALUES(?,?,'L1')",
        [job, t]
      );
      await pool.query(
        "INSERT INTO baselines(id,projectId,name,taskData) VALUES(?,?,'Original',JSON_ARRAY())",
        [job, job]
      );
      await pool.query("UPDATE projects SET activeBaselineId=? WHERE id=?", [
        job,
        job,
      ]);
      await pool.query(
        "INSERT INTO expenses(projectId,userId,expenseDate,amount) VALUES(?,1,'2026-11-10',25)",
        [job]
      );
    }
  });

  it("removes the job and everything under it, in an order the foreign keys accept", async () => {
    await expect(api.delete({ id: 1, confirm: "J1" })).resolves.toEqual({
      ok: true,
    });
    expect(await count("projects", "id=1")).toBe(0);
    for (const table of OWNED) expect(await count(table), table).toBe(0);
    expect(await count("task_dependencies", "successorId IN (11,12)")).toBe(0);
    expect(await count("task_assignments", "taskId IN (10,11,12)")).toBe(0);
    expect(await count("daily_report_crew", "reportId=1")).toBe(0);
    // The other job is whole.
    expect(await count("projects", "id=2")).toBe(1);
    expect(await count("tasks", "projectId=2")).toBe(3);
    expect(await count("time_entries", "projectId=2")).toBe(1);
    expect(await count("daily_report_progress", "projectId=2")).toBe(1);
    expect(await count("baselines", "projectId=2")).toBe(1);
    expect(await count("task_dependencies", "successorId=22")).toBe(1);
  });

  it("needs the job number typed, and deletes nothing without it", async () => {
    await expect(api.delete({ id: 1, confirm: "wrong" })).rejects.toThrow(
      /job number/
    );
    expect(await count("tasks")).toBe(3);
  });

  it("refuses a job with posted history and leaves all of it in place", async () => {
    await pool.query(
      "INSERT INTO daily_report_postings(reportId,action,actorId,snapshot) VALUES(1,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',1)))"
    );
    await expect(api.delete({ id: 1, confirm: "J1" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(await count("projects", "id=1")).toBe(1);
    expect(await count("tasks")).toBe(3);
    expect(await count("time_entries")).toBe(1);
    expect(await count("daily_reports")).toBe(1);
  });

  it("the database itself refuses to drop a task that time is booked to, or a job that still has tasks", async () => {
    await expect(pool.query("DELETE FROM tasks WHERE id=11")).rejects.toThrow(
      /foreign key constraint fails/
    );
    await expect(pool.query("DELETE FROM projects WHERE id=1")).rejects.toThrow(
      /foreign key constraint fails/
    );
    // A delivery only points at its sequence; removing a task with nothing booked unlinks it.
    await pool.query("DELETE FROM tasks WHERE id=12");
    expect(await count("task_dependencies", "successorId=12")).toBe(0);
  });
});
