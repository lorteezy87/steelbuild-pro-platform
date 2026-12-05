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
    // Covered by foreign keys since migration 0040.
    "documents",
    "drawing_sets",
    "drawing_sheets",
    "comments",
    "equipment_bookings",
    "lift_plans",
    "model_imports",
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
      "assistant_memories",
      "equipment",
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
      // Rows under the job that 0040 puts behind foreign keys.
      await pool.query(
        "INSERT INTO documents(projectId,name) VALUES(?,'Contract')",
        [job]
      );
      await pool.query(
        "INSERT INTO drawing_sets(id,projectId,number,name) VALUES(?,?,'IFC','Issued for construction')",
        [job, job]
      );
      await pool.query(
        "INSERT INTO drawing_sheets(projectId,setId,sheetNumber,sheetKey,title) VALUES(?,?,'S-101','s101','Framing')",
        [job, job]
      );
      await pool.query(
        "INSERT INTO comments(projectId,entityType,entityId,userId,body) VALUES(?,'project',?,1,'Note')",
        [job, job]
      );
      await pool.query("INSERT INTO equipment(id,name) VALUES(?,?)", [
        job,
        `Crane ${job}`,
      ]);
      await pool.query(
        "INSERT INTO equipment_bookings(equipmentId,projectId,startDate,endDate) VALUES(?,?,'2026-11-10','2026-11-12')",
        [job, job]
      );
      await pool.query(
        "INSERT INTO lift_plans(projectId,name,data) VALUES(?,'Pick 1','{}')",
        [job]
      );
      await pool.query(
        "INSERT INTO model_imports(projectId,name,format,fileName,fileKey,sizeBytes,sha256) VALUES(?,'Model','ifc','m.ifc','k',1,REPEAT('a',64))",
        [job]
      );
      await pool.query(
        "INSERT INTO assistant_memories(id,projectId,kind,scope,body,source,createdBy) VALUES(?,?,'fact','job','Crane pad at grid A','user',1)",
        [job, job]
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
    // Bookings, lift plans and model imports were left behind before; now they go with the job.
    expect(await count("equipment", "1=1")).toBe(2);
    // A memory about the job outlives it, no longer tied to it.
    expect(
      (
        await pool.query("SELECT projectId FROM assistant_memories WHERE id=1")
      )[0]
    ).toEqual([{ projectId: null }]);
    expect(await count("projects", "id=2")).toBe(1);
    expect(await count("lift_plans", "projectId=2")).toBe(1);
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
    // Rows under a job keep it in place too: a hand-run delete cannot strand a lift plan or a drawing.
    await pool
      .query("DELETE FROM tasks WHERE projectId=1 ORDER BY id DESC")
      .catch(() => {});
    for (const table of ["lift_plans", "drawing_sheets", "documents"]) {
      const [[child]] = (await pool.query(
        `SELECT COUNT(*) n FROM ${table} WHERE projectId=1`
      )) as any;
      expect(child.n, table).toBe(1);
    }
    await expect(
      pool.query(
        "INSERT INTO lift_plans(projectId,name,data) VALUES(999,'Nowhere','{}')"
      )
    ).rejects.toThrow(/foreign key constraint fails/);
    // A delivery only points at its sequence; removing a task with nothing booked unlinks it.
    await pool.query("DELETE FROM tasks WHERE id=12");
    expect(await count("task_dependencies", "successorId=12")).toBe(0);
  });

  it("clears rows a deleted job left behind when the keys are added, so no company fails to start", async () => {
    const scratch = `${name}_m`;
    await admin.query(`CREATE DATABASE ${scratch}`);
    const uri = new URL(url!);
    uri.pathname = "/" + scratch;
    const c = mysql.createPool({ uri: uri.toString(), connectionLimit: 1 });
    try {
      const files = readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort();
      const run = async (file: string) => {
        for (const statement of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(x => x.trim()))
          await c.query(statement);
      };
      const at = files.findIndex(f => f.startsWith("0040_"));
      for (const file of files.slice(0, at)) await run(file);
      await c.query(
        "INSERT INTO projects(id,code,name,state) VALUES(1,'J1','Kept','active')"
      );
      // Left behind by a job (id 7) deleted before 0040.
      await c.query(
        "INSERT INTO lift_plans(projectId,name,data) VALUES(7,'Orphan','{}'),(1,'Kept','{}')"
      );
      await c.query("INSERT INTO documents(projectId,name) VALUES(7,'Orphan')");
      await c.query(
        "INSERT INTO assistant_memories(projectId,kind,scope,body,source,createdBy) VALUES(7,'fact','job','x','user',1)"
      );
      await run(files[at]);
      const [plans] = (await c.query("SELECT name FROM lift_plans")) as any;
      expect(plans).toEqual([{ name: "Kept" }]);
      const [docs] = (await c.query("SELECT COUNT(*) n FROM documents")) as any;
      expect(docs[0].n).toBe(0);
      const [memories] = (await c.query(
        "SELECT projectId FROM assistant_memories"
      )) as any;
      expect(memories).toEqual([{ projectId: null }]);
    } finally {
      await c.end();
      await admin.query(`DROP DATABASE ${scratch}`);
    }
  }, 120_000);
});
