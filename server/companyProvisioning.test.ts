import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import {
  mkdtemp,
  writeFile,
  readFile,
  mkdir,
  access,
  rm,
  cp,
  appendFile,
} from "node:fs/promises";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { provisionCompany, type CompanyManifest } from "./companyProvisioning";
import { runWithTenant } from "./tenancy";
import { ensureBootstrap } from "./bootstrap";
import { onboardingRouter } from "./routers/onboarding";
import { closeTenantDatabases, getUserByOpenId } from "./db";

const admin =
  process.env.PROVISIONING_TEST_DATABASE_URL ?? process.env.POSTING_TEST_MYSQL;
describe.skipIf(admin !== "mysql://root@127.0.0.1:33079")(
  "operator company provisioning against isolated MySQL",
  () => {
    const fixtures: { root: string; id: string }[] = [];
    // The host the database sees this test coming from: "localhost" for a server on this machine,
    // the bridge address for a database in a container (CI). A new account is created for that host.
    let accountHost = "localhost";
    beforeAll(async () => {
      vi.stubEnv("SHARED_HOSTING", "true");
      vi.stubEnv("LOCAL_MODE", "false");
      const c = await mysql.createConnection(admin!);
      try {
        const [rows] = await c.query<mysql.RowDataPacket[]>(
          "SELECT SUBSTRING_INDEX(USER(), '@', -1) AS host"
        );
        accountHost = String(rows[0].host);
      } finally {
        await c.end();
      }
    });
    afterAll(async () => {
      await closeTenantDatabases();
      const c = await mysql.createConnection(admin!);
      try {
        for (const f of fixtures) {
          if (
            !/^ks[a-f0-9]{16}$/.test(f.id) ||
            path.dirname(path.resolve(f.root)) !== path.resolve(os.tmpdir()) ||
            !path.basename(f.root).startsWith("keystone-provision-")
          )
            throw new Error("Unsafe fixture cleanup");
          await c.query("DROP DATABASE IF EXISTS ??", [f.id]);
          await c.query("DROP USER IF EXISTS ?@?", [f.id, accountHost]);
          await rm(f.root, { recursive: true, force: true });
        }
      } finally {
        await c.end();
        vi.unstubAllEnvs();
      }
    });
    async function fixture() {
      const root = await mkdtemp(path.join(os.tmpdir(), "keystone-provision-"));
      const id = "ks" + randomBytes(8).toString("hex");
      const endpoint = new URL(admin!);
      fixtures.push({ root, id });
      const m: CompanyManifest = {
        version: 1,
        operationId: randomBytes(16).toString("hex"),
        privatePathsVerified: true,
        operator: "integration-test",
        reason: "isolated local provisioning verification",
        verificationReference: "test-provider-verified",
        tenant: {
          id,
          hosts: [id + ".example.test"],
          storageRoot: path.join(root, "storage"),
          env: {
            MANUS_PROJECT_ID: "test-app",
            MANUS_OAUTH_API_URL: "https://auth.example.test",
            MANUS_OAUTH_PORTAL_URL: "https://login.example.test",
          },
        },
        database: {
          host: endpoint.hostname,
          port: Number(endpoint.port || 3306),
          schema: id,
          username: id,
          accountHost,
        },
        initialAdmin: { openId: "verified-" + id },
        baseRegistry: null,
        candidateRegistry: path.join(root, "candidate.json"),
      };
      const manifest = path.join(root, "manifest.json");
      await writeFile(manifest, JSON.stringify(m), { mode: 0o600 });
      return { root, m, manifest };
    }
    it("plans without resources, stages once, retries without duplicating admin/audit and grants only DML", async () => {
      const { m, manifest } = await fixture();
      expect(await provisionCompany(manifest, false, admin!)).toMatchObject({
        status: "planned",
        activation: false,
      });
      await expect(access(manifest + ".state.json")).rejects.toThrow();
      expect(await provisionCompany(manifest, true, admin!)).toMatchObject({
        status: "staged",
        activation: false,
      });
      const candidate = await readFile(m.candidateRegistry, "utf8");
      expect(await provisionCompany(manifest, true, admin!)).toMatchObject({
        status: "staged",
      });
      expect(await readFile(m.candidateRegistry, "utf8")).toBe(candidate);
      const tenant = JSON.parse(candidate)[0];
      const c = await mysql.createConnection(tenant.databaseUrl);
      await runWithTenant(tenant, async () => {
        await ensureBootstrap();
        const user = await getUserByOpenId(m.initialAdmin.openId);
        const caller = onboardingRouter.createCaller({
          user,
          req: {},
          res: {},
        } as any);
        expect(await caller.status()).toMatchObject({
          billingEnabled: false,
          firstProjectId: null,
        });
        await caller.saveProfile({
          name: "Provisioned company",
          timezone: "America/Phoenix",
        });
        expect(await caller.status()).toMatchObject({
          checklist: { profile: true },
        });
      });
      try {
        const [users] = await c.query<any[]>(
          "SELECT role,accessType,isActive FROM users"
        );
        expect(users).toHaveLength(1);
        expect(users[0]).toMatchObject({
          role: "admin",
          accessType: "full",
          isActive: 1,
        });
        const [audit] = await c.query<any[]>(
          "SELECT action FROM tenant_membership_audit"
        );
        expect(audit).toHaveLength(1);
        await expect(
          c.query("CREATE TABLE forbidden (id INT)")
        ).rejects.toThrow();
        await expect(c.query("SELECT User FROM mysql.user")).rejects.toThrow();
      } finally {
        await c.end();
      }
    }, 60000);
    it("serializes concurrent attempts and permits a clean completed retry", async () => {
      const { manifest } = await fixture();
      const results = await Promise.allSettled([
        provisionCompany(manifest, true, admin!),
        provisionCompany(manifest, true, admin!),
      ]);
      expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter(r => r.status === "rejected")).toHaveLength(1);
      expect(await provisionCompany(manifest, true, admin!)).toMatchObject({
        status: "staged",
      });
    }, 60000);
    it("refuses an unrelated existing schema without a journal or mutation", async () => {
      const { m, manifest } = await fixture();
      const c = await mysql.createConnection(admin!);
      try {
        await c.query("CREATE DATABASE ??", [m.database.schema]);
        await c.query("CREATE TABLE ??.sentinel (id INT)", [m.database.schema]);
        await expect(provisionCompany(manifest, true, admin!)).rejects.toThrow(
          "refusing to adopt"
        );
        await expect(access(manifest + ".state.json")).rejects.toThrow();
        await c.query("SELECT * FROM ??.sentinel", [m.database.schema]);
      } finally {
        await c.end();
      }
    });
    it("refuses foreign account, preexisting storage, mismatched endpoints and unsafe private paths", async () => {
      const f = await fixture();
      const c = await mysql.createConnection(admin!);
      try {
        await c.query(
          "CREATE USER ?@? IDENTIFIED BY 'isolated-test-only-password'",
          [f.m.database.username, accountHost]
        );
        await expect(
          provisionCompany(f.manifest, true, admin!)
        ).rejects.toThrow("refusing to adopt");
      } finally {
        await c.end();
      }
      const g = await fixture();
      await mkdir(g.m.tenant.storageRoot, { mode: 0o700 });
      await expect(provisionCompany(g.manifest, true, admin!)).rejects.toThrow(
        "refusing to adopt"
      );
      const h = await fixture();
      h.m.database.port++;
      await writeFile(h.manifest, JSON.stringify(h.m));
      await expect(provisionCompany(h.manifest, true, admin!)).rejects.toThrow(
        "same host and port"
      );
      const j = await fixture();
      j.m.tenant.storageRoot = j.root;
      await writeFile(j.manifest, JSON.stringify(j.m));
      await expect(provisionCompany(j.manifest, true, admin!)).rejects.toThrow(
        "must not overlap"
      );
    });
    it("fails closed on uncertain checkpoints and changed inputs without resetting membership", async () => {
      const { m, manifest } = await fixture();
      await provisionCompany(manifest, true, admin!);
      const stateFile = manifest + ".state.json";
      const state = JSON.parse(await readFile(stateFile, "utf8"));
      state.pending = "migration:simulated-interruption:0";
      await writeFile(stateFile, JSON.stringify(state));
      await expect(provisionCompany(manifest, true, admin!)).rejects.toThrow(
        "operator reconciliation required"
      );
      delete state.pending;
      await writeFile(stateFile, JSON.stringify(state));
      const tenant = JSON.parse(await readFile(m.candidateRegistry, "utf8"))[0];
      const c = await mysql.createConnection(tenant.databaseUrl);
      try {
        await c.query("UPDATE users SET isActive=false");
        await provisionCompany(manifest, true, admin!);
        const [users] = await c.query<any[]>("SELECT isActive FROM users");
        expect(users[0].isActive).toBe(0);
      } finally {
        await c.end();
      }
      m.initialAdmin.openId = "different-provider-id";
      await writeFile(manifest, JSON.stringify(m));
      await expect(provisionCompany(manifest, true, admin!)).rejects.toThrow(
        "changed"
      );
    }, 60000);
    it("merges existing registry entries and rejects duplicate company hosts before resources", async () => {
      const a = await fixture();
      await provisionCompany(a.manifest, true, admin!);
      const b = await fixture();
      b.m.baseRegistry = a.m.candidateRegistry;
      await writeFile(b.manifest, JSON.stringify(b.m));
      await provisionCompany(b.manifest, true, admin!);
      const candidate = JSON.parse(
        await readFile(b.m.candidateRegistry, "utf8")
      );
      expect(candidate).toHaveLength(2);
      expect(candidate[0]).toEqual(
        JSON.parse(await readFile(a.m.candidateRegistry, "utf8"))[0]
      );
      const d = await fixture();
      d.m.baseRegistry = b.m.candidateRegistry;
      d.m.tenant.hosts = a.m.tenant.hosts;
      await writeFile(d.manifest, JSON.stringify(d.m));
      await expect(provisionCompany(d.manifest, true, admin!)).rejects.toThrow(
        "unique"
      );
      await expect(access(d.manifest + ".state.json")).rejects.toThrow();
    }, 60000);
    it("never prints private JSON parser content through the CLI", async () => {
      const f = await fixture();
      const secret = "DO-NOT-PRINT-PRIVATE-SECRET";
      await writeFile(f.manifest, '{"secret":"' + secret + '", broken');
      let output = "";
      try {
        execFileSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "scripts/provision-company.ts",
            "--apply",
            "--manifest",
            f.manifest,
          ],
          {
            env: { ...process.env, PROVISIONING_ADMIN_DATABASE_URL: admin },
            encoding: "utf8",
            stdio: "pipe",
          }
        );
      } catch (e: any) {
        output = String(e.stdout) + String(e.stderr);
      }
      expect(output).toContain("Provisioning failed");
      expect(output).not.toContain(secret);
    });
    it("persists a real failed DDL checkpoint and refuses ambiguous replay without removing completed tables", async () => {
      const f = await fixture();
      const source = path.join(f.root, "migration-source");
      await mkdir(source, { mode: 0o700 });
      await cp(path.resolve("drizzle"), path.join(source, "drizzle"), {
        recursive: true,
      });
      await appendFile(
        path.join(source, "drizzle", "0000_initial_users.sql"),
        "\n--> statement-breakpoint\nINVALID INTENTIONAL FIXTURE SQL;"
      );
      await expect(
        provisionCompany(f.manifest, true, admin!, source)
      ).rejects.toThrow();
      const state = JSON.parse(
        await readFile(f.manifest + ".state.json", "utf8")
      );
      expect(state.pending).toBe("migration:0000_initial_users:1");
      expect(state.done).toContain("migration:0000_initial_users:0");
      await expect(access(f.m.candidateRegistry)).rejects.toThrow();
      await expect(
        provisionCompany(f.manifest, true, admin!, source)
      ).rejects.toThrow("operator reconciliation required");
      const c = await mysql.createConnection(admin!);
      try {
        await c.query("SELECT id FROM ??.users LIMIT 0", [f.m.database.schema]);
      } finally {
        await c.end();
      }
    });
  }
);
