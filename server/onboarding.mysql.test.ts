import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { runWithTenant, type Tenant } from "./tenancy";
import { closeTenantDatabases } from "./db";
import {
  createInvite,
  claimInvite,
  approveInvite,
  revokeInvite,
  hashInvite,
} from "./services/invitations";
import { ensureBootstrap } from "./bootstrap";
import { onboardingRouter } from "./routers/onboarding";
import { getUserByOpenId } from "./db";
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
(enabled ? describe : describe.skip)("customer invitations real MySQL", () => {
  let root: mysql.Connection;
  const connections: mysql.Connection[] = [],
    tenants: Tenant[] = [],
    names: string[] = [];
  const scope = <T>(i: number, fn: () => T) => runWithTenant(tenants[i], fn);
  const make = () =>
    scope(0, () =>
      createInvite(1, {
        email: "intended@example.invalid",
        roleKey: "reviewer",
        projectId: 1,
        expiresInDays: 7,
      })
    );
  const secret = (invite: { joinPath: string }) =>
    invite.joinPath.split("=")[1];
  beforeAll(async () => {
    vi.stubEnv("SHARED_HOSTING", "true");
    vi.stubEnv("LOCAL_MODE", "false");
    root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL!);
    for (const label of ["alpha", "beta"]) {
      const name = `ksinvite${Date.now().toString(36)}${label}`;
      names.push(name);
      const password = randomBytes(24).toString("hex");
      await root.query(`CREATE DATABASE \`${name}\``);
      await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [password]);
      await root.query(
        `GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`
      );
      const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
      const c = await mysql.createConnection(databaseUrl);
      connections.push(c);
      await migrate(drizzle(c), { migrationsFolder: "./drizzle" });
      const [tables] = await c.query<mysql.RowDataPacket[]>(
        "SHOW TABLES LIKE 'tenant_invitations'"
      );
      if (!tables.length)
        await c.query(
          await readFile("drizzle/0014_customer_onboarding.sql", "utf8")
        );
      await c.query(
        "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'admin','Administrator','admin','full')"
      );
      await c.query("INSERT INTO projects(id,name) VALUES(1,'First job')");
      tenants.push({
        id: `invite-${label}`,
        hosts: [`${label}.example.test`],
        databaseUrl,
        storageRoot: `C:/fixture/${name}`,
        env: {
          MANUS_PROJECT_ID: "fixture",
          MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
        },
      });
      await scope(tenants.length - 1, () => ensureBootstrap());
    }
  }, 120_000);
  afterAll(async () => {
    await closeTenantDatabases();
    for (const c of connections) await c.end();
    if (root) {
      for (const name of names) {
        await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
        await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
      }
      await root.end();
    }
    vi.unstubAllEnvs();
  });
  it("guards administration, validates timezone, and persists idempotent setup without enabling billing", async () => {
    await scope(0, async () => {
      const user = await getUserByOpenId("admin");
      const caller = onboardingRouter.createCaller({
        user,
        req: {},
        res: {},
      } as any);
      await expect(
        caller.saveProfile({ name: "Company", timezone: "not/a/timezone" })
      ).rejects.toThrow();
      await caller.saveProfile({
        name: "Customer company",
        timezone: "America/Phoenix",
      });
      await caller.saveProfile({
        name: "Customer company",
        timezone: "America/Phoenix",
      });
      const status = await caller.status();
      expect(status.profile).toEqual({
        name: "Customer company",
        timezone: "America/Phoenix",
      });
      expect(status.checklist.profile).toBe(true);
      expect(status.billingEnabled).toBe(false);
      const member = onboardingRouter.createCaller({
        user: { ...user, role: "user" },
        req: {},
        res: {},
      } as any);
      await expect(member.invitations.list()).rejects.toThrow();
      await expect(
        member.saveProfile({ name: "Attacker", timezone: "UTC" })
      ).rejects.toThrow();
      const anonymous = onboardingRouter.createCaller({
        user: null,
        req: {},
        res: {},
      } as any);
      await expect(
        anonymous.invitations.create({
          email: "a@example.invalid",
          projectId: 1,
          roleKey: "viewer",
        })
      ).rejects.toThrow();
    });
  });
  it("hashes tokens, isolates tenants, and requires explicit stable identity approval despite mismatched email", async () => {
    const invite = await make(),
      token = secret(invite);
    const [rows] = await connections[0].query<mysql.RowDataPacket[]>(
      "SELECT * FROM tenant_invitations WHERE id=?",
      [invite.id]
    );
    expect(rows[0].tokenHash).toBe(hashInvite(token));
    expect(rows[0].tokenHash).not.toBe(token);
    await expect(
      scope(1, () => claimInvite(token, { openId: "outsider" }))
    ).rejects.toThrow();
    await scope(0, () =>
      claimInvite(token, {
        openId: "verified-provider-1",
        email: "unverified-other@example.invalid",
        name: "Review me",
      })
    );
    const [before] = await connections[0].query<mysql.RowDataPacket[]>(
      "SELECT * FROM users WHERE openId=?",
      ["verified-provider-1"]
    );
    expect(before).toHaveLength(0);
    await expect(
      scope(0, () => approveInvite(1, invite.id, "wrong-provider"))
    ).rejects.toThrow();
    const approved = await scope(0, () =>
      approveInvite(1, invite.id, "verified-provider-1")
    );
    const [roles] = await connections[0].query<mysql.RowDataPacket[]>(
      "SELECT * FROM role_assignments WHERE userId=?",
      [approved.userId]
    );
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ scopeType: "project", scopeId: 1 });
    await expect(
      scope(0, () => approveInvite(1, invite.id, "verified-provider-1"))
    ).rejects.toThrow();
    await expect(
      scope(0, () => claimInvite(token, { openId: "replay" }))
    ).rejects.toThrow();
  });
  it("allows only one concurrent claimant and one approval", async () => {
    const invite = await make(),
      token = secret(invite);
    const claims = await Promise.allSettled(
      ["race-a", "race-b"].map(openId =>
        scope(0, () => claimInvite(token, { openId }))
      )
    );
    expect(claims.filter(v => v.status === "fulfilled")).toHaveLength(1);
    const [rows] = await connections[0].query<mysql.RowDataPacket[]>(
      "SELECT claimedOpenId FROM tenant_invitations WHERE id=?",
      [invite.id]
    );
    const approvals = await Promise.allSettled(
      [1, 2].map(() =>
        scope(0, () => approveInvite(1, invite.id, rows[0].claimedOpenId))
      )
    );
    expect(approvals.filter(v => v.status === "fulfilled")).toHaveLength(1);
  });
  it("rejects revoked and expired secrets and expiry after claim", async () => {
    const revoked = await make();
    await scope(0, () => revokeInvite(1, revoked.id));
    await expect(
      scope(0, () => claimInvite(secret(revoked), { openId: "revoked" }))
    ).rejects.toThrow();
    const expired = await make();
    await connections[0].query(
      "UPDATE tenant_invitations SET expiresAt=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?",
      [expired.id]
    );
    await expect(
      scope(0, () => claimInvite(secret(expired), { openId: "expired" }))
    ).rejects.toThrow();
    const late = await make();
    await scope(0, () => claimInvite(secret(late), { openId: "late" }));
    await connections[0].query(
      "UPDATE tenant_invitations SET expiresAt=DATE_SUB(NOW(),INTERVAL 1 DAY) WHERE id=?",
      [late.id]
    );
    await expect(
      scope(0, () => approveInvite(1, late.id, "late"))
    ).rejects.toThrow();
  });
  it("rolls back membership when audit persistence fails", async () => {
    const invite = await make();
    await scope(0, () => claimInvite(secret(invite), { openId: "rollback" }));
    await connections[0].query(
      "RENAME TABLE tenant_membership_audit TO fixture_unavailable_audit"
    );
    try {
      await expect(
        scope(0, () => approveInvite(1, invite.id, "rollback"))
      ).rejects.toThrow();
      const [rows] = await connections[0].query<mysql.RowDataPacket[]>(
        "SELECT * FROM users WHERE openId=?",
        ["rollback"]
      );
      expect(rows).toHaveLength(0);
    } finally {
      await connections[0].query(
        "RENAME TABLE fixture_unavailable_audit TO tenant_membership_audit"
      );
    }
  });
});
