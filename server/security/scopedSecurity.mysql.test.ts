import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { readFileSync, readdirSync } from "node:fs";
import { ALL_PRIVILEGES, type Privilege } from "@shared/domain";
import { effectivePrivileges } from "./access";
import {
  hasPriv,
  loadSecurity,
  projectPrivs,
  requireJobModule,
  sec,
  secFor,
} from "./guard";

const url = process.env.POSTING_TEST_MYSQL;
const person = (id: number, role = "user") =>
  ({
    id,
    name: `Person ${id}`,
    email: `p${id}@example.test`,
    isActive: true,
    accessType: "full",
    role,
  }) as never;
const sorted = (set: Set<Privilege>) => Array.from(set).sort();

/**
 * A check on one job reads only that job. These tests hold it to the rule that matters: for the job
 * it was loaded for, the answer is exactly the answer the load of every job gives.
 */
(url ? describe : describe.skip)("security loaded for one job", () => {
  const name = `keystone_scoped_sec_${Date.now()}`;
  let admin: Pool, pool: Pool;
  // 1: manages job 1.  2: role on workspace 2.  3: role on job 3 only, with a deny.
  // 4: company-wide role.  5: assigned to a task on job 2.  6: nothing.  9: administrator.
  const people = [1, 2, 3, 4, 5, 6];
  const jobs = [1, 2, 3, 4];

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
    await pool.query("DELETE FROM role_assignments");
    await pool.query("DELETE FROM role_privileges");
    await pool.query("DELETE FROM security_roles");
    await pool.query(
      "INSERT INTO workspaces(id,name) VALUES(1,'North'),(2,'South') ON DUPLICATE KEY UPDATE name=VALUES(name)"
    );
    await pool.query(
      "INSERT INTO projects(id,workspaceId,managerId,code,name,state) VALUES(1,1,1,'J1','One','active'),(2,2,NULL,'J2','Two','active'),(3,1,NULL,'J3','Three','active'),(4,2,NULL,'J4','Four','active')"
    );
    await pool.query(
      "INSERT INTO security_roles(id,`key`,name) VALUES(1,'project_manager','PM'),(2,'assignee','Assignee'),(3,'viewer','Viewer'),(4,'editor','Editor'),(5,'no_money','No money')"
    );
    await pool.query(
      "INSERT INTO role_privileges(roleId,privilege,effect) VALUES(1,'project.view','grant'),(1,'project.edit','grant'),(1,'task.edit','grant'),(1,'project.financials','grant'),(2,'project.view','grant'),(2,'task.progress','grant'),(3,'project.view','grant'),(4,'project.view','grant'),(4,'task.edit','grant'),(4,'project.financials','grant'),(5,'project.financials','deny')"
    );
    await pool.query(
      "INSERT INTO role_assignments(userId,roleId,scopeType,scopeId) VALUES(2,4,'workspace',2),(3,4,'project',3),(3,5,'project',3),(4,3,'global',NULL)"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,name,kind,durationDays,sortOrder) VALUES(20,2,'Erect','task',1,10)"
    );
    await pool.query(
      "INSERT INTO task_assignments(taskId,userId,allocationPct) VALUES(20,5,100)"
    );
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });

  it("gives the same privileges on its job as the load of every job, for every kind of grant", async () => {
    let compared = 0;
    for (const id of people) {
      const full = await loadSecurity(person(id));
      for (const job of jobs) {
        const scoped = await loadSecurity(person(id), job);
        expect(
          sorted(effectivePrivileges(scoped, job)),
          `person ${id} on job ${job}`
        ).toEqual(sorted(effectivePrivileges(full, job)));
        compared++;
      }
      expect(
        sorted(effectivePrivileges(await loadSecurity(person(id), null), null))
      ).toEqual(sorted(effectivePrivileges(full, null)));
    }
    expect(compared).toBe(24);
  });

  it("covers the cases the comparison depends on", async () => {
    const on = async (id: number, job: number) =>
      effectivePrivileges(await loadSecurity(person(id), job), job);
    expect((await on(1, 1)).has("project.edit")).toBe(true); // manager of the job
    expect((await on(1, 2)).size).toBe(0);
    expect((await on(2, 4)).has("task.edit")).toBe(true); // role on the job's workspace
    expect((await on(2, 1)).has("project.view")).toBe(false);
    expect((await on(3, 3)).has("task.edit")).toBe(true); // role on the job
    expect((await on(3, 3)).has("project.financials")).toBe(false); // deny wins
    expect((await on(4, 3)).has("project.view")).toBe(true); // company-wide role
    expect((await on(5, 2)).has("task.progress")).toBe(true); // assigned on the job
    expect((await on(5, 4)).size).toBe(0);
    expect((await on(6, 1)).size).toBe(0);
    expect((await on(9, 1)).size).toBe(0); // not an administrator by role field alone
    const boss = effectivePrivileges(
      await loadSecurity(person(9, "admin"), 1),
      1
    );
    expect(boss.size).toBe(Object.keys(ALL_PRIVILEGES).length);
  });

  it("knows nothing about a job it was not loaded for, so it allows nothing there", async () => {
    const forJobOne = await loadSecurity(person(1), 1);
    expect(effectivePrivileges(forJobOne, 2).size).toBe(0);
    const workspaceRole = await loadSecurity(person(2), 2);
    // Person 2 really does have access to job 4; a result loaded for job 2 must not be reused for it.
    expect(effectivePrivileges(workspaceRole, 4).has("project.view")).toBe(
      false
    );
    expect(workspaceRole.projectWorkspace.size).toBe(1);
  });

  it("checks one job without loading the others, and reuses a full load when the request has one", async () => {
    const ctx = { user: person(2), req: {} } as never as Parameters<
      typeof sec
    >[0];
    await requireJobModule(ctx, 4, "task.edit");
    expect(await hasPriv(ctx, "task.edit", 2)).toBe(true);
    expect(await hasPriv(ctx, "task.edit", 1)).toBe(false);
    expect((await projectPrivs(ctx, 1)).length).toBe(0);
    await expect(requireJobModule(ctx, 1, "project.view")).rejects.toThrow(
      /Missing privilege/
    );
    expect(ctx.sec).toBeUndefined();
    expect((await secFor(ctx, 4)).projectWorkspace.size).toBe(1);
    const full = await sec(ctx);
    expect(full.projectWorkspace.size).toBe(4);
    expect(await secFor(ctx, 3)).toBe(full);
  });
});
