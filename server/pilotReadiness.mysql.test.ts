import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { randomBytes } from "node:crypto";
import { runWithTenant, type Tenant } from "./tenancy";
import { closeTenantDatabases, getUserByOpenId } from "./db";
import { ensureBootstrap } from "./bootstrap";
import { seatsInUse } from "./billing/entitlements";
import { onboardingRouter } from "./routers/onboarding";
import { companyFunnel } from "./control/funnel";
import { companyUsage } from "./control/usage";

const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";

/** Field sign-ins, the removable example job and the funnel report, against a migrated company database. */
(enabled ? describe : describe.skip)("pilot readiness on real MySQL", () => {
  let root: mysql.Connection;
  let c: mysql.Connection;
  let tenant: Tenant;
  const name = `kspilot${Date.now().toString(36)}`;
  const scope = <T>(fn: () => T) => runWithTenant(tenant, fn);
  const admin = async () => {
    const user = await getUserByOpenId("admin");
    return onboardingRouter.createCaller({ user, req: {}, res: {} } as any);
  };

  beforeAll(async () => {
    vi.stubEnv("SHARED_HOSTING", "true");
    vi.stubEnv("LOCAL_MODE", "false");
    root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL!);
    const password = randomBytes(24).toString("hex");
    await root.query(`CREATE DATABASE \`${name}\``);
    await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [password]);
    await root.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`);
    const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
    c = await mysql.createConnection(databaseUrl);
    await migrate(drizzle(c), { migrationsFolder: "./drizzle" });
    await c.query(
      "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'admin','Administrator','admin','full')"
    );
    tenant = {
      id: "pilot-fixture",
      hosts: ["pilot.example.test"],
      databaseUrl,
      storageRoot: `C:/fixture/${name}`,
      env: {
        MANUS_PROJECT_ID: "fixture",
        MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
      },
    };
    await scope(() => ensureBootstrap());
  }, 120_000);

  afterAll(async () => {
    await closeTenantDatabases();
    if (c) await c.end();
    if (root) {
      await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
      await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
      await root.end();
    }
    vi.unstubAllEnvs();
  });

  it("counts crew as field sign-ins and everyone else, and every administrator, as office seats", async () => {
    await c.query(
      `INSERT INTO users(id,openId,name,role,accessType,isActive) VALUES
        (11,'u11','PM','user','full',1),
        (12,'u12','Foreman','user','team_member',1),
        (13,'u13','Ironworker','user','timesheet',1),
        (14,'u14','Logs only','user','app_only',1),
        (15,'u15','Admin on crew access','admin','team_member',1),
        (16,'u16','Crew record','user','passive',1),
        (17,'u17','Left','user','team_member',0)`
    );
    await scope(async () => {
      // Administrator (1), PM (11), logs only (14), administrator on crew access (15).
      expect(await seatsInUse()).toBe(4);
      expect(await seatsInUse(undefined, undefined, "field")).toBe(2);
      // The person being changed is left out of the count.
      expect(await seatsInUse(undefined, 12, "field")).toBe(1);
      expect(await seatsInUse(undefined, 11, "office")).toBe(3);
    });
  });

  it("adds an example job that is not the company's first job, and removes all of it", async () => {
    await scope(async () => {
      const caller = await admin();
      expect((await caller.exampleJob()).projectId).toBeNull();
      const first = await caller.loadExampleJob();
      expect(first.created).toBe(true);
      // Two administrators pressing the button together still get one job.
      const both = await Promise.all([
        caller.loadExampleJob(),
        caller.loadExampleJob(),
      ]);
      expect(both.map(r => r.projectId)).toEqual([
        first.projectId,
        first.projectId,
      ]);
      // Asking again gives the same job back; it never makes a second one.
      expect(await caller.loadExampleJob()).toEqual({
        projectId: first.projectId,
        created: false,
      });
      expect((await caller.exampleJob()).projectId).toBe(first.projectId);

      const [loads] = await c.query<mysql.RowDataPacket[]>(
        "SELECT sequenceTaskId, needDate, promisedDate FROM deliveries WHERE projectId = ?",
        [first.projectId]
      );
      expect(loads).toHaveLength(3);
      const [sequences] = await c.query<mysql.RowDataPacket[]>(
        "SELECT name, startDate FROM tasks WHERE projectId = ? AND kind = 'sequence'",
        [first.projectId]
      );
      expect(sequences).toHaveLength(3);
      expect(sequences.every(s => s.startDate)).toBe(true);

      // Setup progress, the usage report and the funnel all ignore it.
      expect((await caller.status()).checklist.project).toBe(false);
      const today = new Date().toISOString().slice(0, 10);
      expect((await companyUsage(c, today)).activeJobs).toBe(0);
      expect((await companyFunnel(c, today)).dates.firstJob).toBeNull();

      expect(await caller.removeExampleJob()).toEqual({ removed: true });
      expect((await caller.exampleJob()).projectId).toBeNull();
      for (const [table, column] of [
        ["projects", "id"],
        ["tasks", "projectId"],
        ["deliveries", "projectId"],
        ["project_companies", "projectId"],
      ]) {
        const [[left]] = await c.query<mysql.RowDataPacket[]>(
          `SELECT COUNT(*) AS n FROM \`${table}\` WHERE \`${column}\` = ?`,
          [first.projectId]
        );
        expect(Number(left.n), table).toBe(0);
      }
      const [[companiesLeft]] = await c.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS n FROM companies WHERE name LIKE 'Example %'"
      );
      expect(Number(companiesLeft.n)).toBe(0);
      // Removing it twice is harmless.
      expect(await caller.removeExampleJob()).toEqual({ removed: false });
    });
  });

  it("reads each funnel step from the company's own records", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const empty = await companyFunnel(c, today);
    // Every fixture person has a provider id, so the first two by creation date are the first two steps.
    expect(empty.dates.signedIn).toBe(today);
    expect(empty.dates.secondPerson).toBe(today);
    expect(empty.dates.firstJob).toBeNull();
    expect(empty.dates.firstDailyReport).toBeNull();
    expect(empty.dates.firstPayApp).toBeNull();
    expect(empty.active7).toEqual({ office: 4, field: 2 });

    await c.query(
      "INSERT INTO projects(id,name,code) VALUES(900,'Real job','26-900')"
    );
    await c.query(
      "INSERT INTO daily_reports(projectId,reportDate,status,createdBy) VALUES(900,?,'submitted',1)",
      [today]
    );
    const after = await companyFunnel(c, today);
    expect(after.dates.firstJob).toBe(today);
    expect(after.dates.firstDailyReport).toBe(today);
    expect(after.dates.firstApprovedReport).toBeNull();
  });
});
