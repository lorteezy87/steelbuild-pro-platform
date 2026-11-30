import { beforeAll, afterAll, describe, it, expect } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
(enabled ? describe : describe.skip)(
  "offline membership CLI real MySQL",
  () => {
    let root: mysql.Connection,
      db: mysql.Connection,
      folder: string,
      config: string;
    const name = `ksauth${Date.now().toString(36)}${process.pid}`;
    const run = (action: string, extra: string[] = []) =>
      exec(
        process.execPath,
        [
          "--import",
          "tsx",
          "scripts/provision-tenant-member.ts",
          "--action",
          action,
          "--tenant",
          "alpha",
          "--open-id",
          "verified-provider-member",
          "--operator",
          "fixture-operator",
          "--reason",
          "fixture-approval",
          "--verification",
          "fixture-verified-provider-record",
          ...extra,
        ],
        {
          env: {
            ...process.env,
            SHARED_HOSTING: "true",
            LOCAL_MODE: "false",
            TENANTS_CONFIG_FILE: config,
          },
        }
      );
    beforeAll(async () => {
      root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL!);
      folder = await mkdtemp(path.join(tmpdir(), "ks-auth-cli-"));
      config = path.join(folder, "tenants.json");
      const password = randomBytes(24).toString("hex");
      await root.query(`CREATE DATABASE \`${name}\``);
      await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [password]);
      await root.query(
        `GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`
      );
      const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
      db = await mysql.createConnection(databaseUrl);
      await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
      await writeFile(
        config,
        JSON.stringify([
          {
            id: "alpha",
            hosts: ["alpha.example.test"],
            databaseUrl,
            storageRoot: path.join(folder, "storage"),
            env: {
              MANUS_PROJECT_ID: "fixture",
              MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
            },
          },
        ])
      );
    }, 120_000);
    afterAll(async () => {
      if (db) await db.end();
      if (root) {
        await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
        await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
        await root.end();
      }
      if (folder) await rm(folder, { recursive: true, force: true });
    });
    it("grants and revokes with durable before/after audit and token invalidation", async () => {
      await run("grant", ["--role", "admin"]);
      const [members] = await db.query<mysql.RowDataPacket[]>(
        "SELECT * FROM users"
      );
      expect(members).toHaveLength(1);
      expect(members[0]).toMatchObject({
        openId: "verified-provider-member",
        role: "admin",
        isActive: 1,
      });
      await db.execute(
        "INSERT INTO api_tokens(userId,name,tokenHash,last4) VALUES (?,'fixture','fixture-only-hash','test')",
        [members[0].id]
      );
      await run("revoke");
      const [revoked] = await db.query<mysql.RowDataPacket[]>(
        "SELECT isActive FROM users"
      );
      expect(revoked[0].isActive).toBe(0);
      const [tokens] = await db.query<mysql.RowDataPacket[]>(
        "SELECT * FROM api_tokens"
      );
      expect(tokens).toHaveLength(0);
      const [audit] = await db.query<mysql.RowDataPacket[]>(
        "SELECT * FROM tenant_membership_audit ORDER BY id"
      );
      expect(audit).toHaveLength(2);
      expect(audit.map(r => r.action)).toEqual(["grant", "revoke"]);
      for (const row of audit)
        expect(row).toMatchObject({
          tenantId: "alpha",
          operatorName: "fixture-operator",
          reason: "fixture-approval",
          verificationReference: "fixture-verified-provider-record",
        });
      const json = (v: any) => (typeof v === "string" ? JSON.parse(v) : v);
      expect(json(audit[0].beforeState)).toBeNull();
      expect(json(audit[1].beforeState).isActive).toBe(1);
      expect(json(audit[1].afterState).isActive).toBe(0);
    }, 120_000);
    it("rolls back membership changes if audit persistence fails", async () => {
      await db.query(
        "RENAME TABLE tenant_membership_audit TO fixture_audit_unavailable"
      );
      try {
        await expect(run("grant")).rejects.toThrow();
        const [rows] = await db.query<mysql.RowDataPacket[]>(
          "SELECT isActive FROM users"
        );
        expect(rows[0].isActive).toBe(0);
      } finally {
        await db.query(
          "RENAME TABLE fixture_audit_unavailable TO tenant_membership_audit"
        );
      }
    }, 120_000);
  }
);
