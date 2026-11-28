import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeControlPool,
  controlPool,
  ensureControlSchema,
  getCompanyAccount,
  insertCompany,
  readCompanyConfig,
  updateCompanyBilling,
} from "../control/store";
import { closeTenantDatabases } from "../db";
import {
  createCompanyDatabase,
  databaseNameFor,
  migrateCompanyDatabase,
} from "../provisioning";
import { createArchive } from "../services/offsiteBackup";
import {
  companyPrefix,
  CONTROL_PREFIX,
  runSharedBackups,
  sharedBackupConfig,
} from "../services/sharedBackup";
import {
  loadTenantRegistry,
  reloadTenants,
  resetTenantRegistryState,
} from "../tenantRegistry";
import { importBackup } from "./importBackup";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const run = randomBytes(3).toString("hex");
const controlSchema = `sbpctlimp${run}`;
const sourceSchema = `sbpsrc${run}`;
const existing = `i${run}live`;
const rehearsal = `i${run}reh`;
const EMAIL = "owner@source.test";
const PROVEN = "user_proven_identity_01";

describe.skipIf(!enabled)(
  "moving a self-hosted site in from its backup",
  () => {
    const saved = { ...process.env };
    let root: mysql.Connection;
    let dataDir: string;
    let archive: string;
    /** A stand-in bucket: just enough of the storage API for list, put, get and delete. */
    const bucket = new Map<string, { body: Buffer; at: Date }>();
    let storage: Server;
    const made: string[] = [sourceSchema];

    const inCompany = async <T>(
      id: string,
      fn: (c: mysql.Connection) => Promise<T>
    ) => {
      const config = await readCompanyConfig(id);
      const c = await mysql.createConnection(config!.config.databaseUrl);
      try {
        return await fn(c);
      } finally {
        await c.end();
      }
    };

    beforeAll(async () => {
      dataDir = await mkdtemp(path.join(tmpdir(), "sbp-import-test-"));
      Object.assign(process.env, {
        SHARED_HOSTING: "true",
        NODE_ENV: "test",
        CONTROL_DATABASE_URL: `${admin}/${controlSchema}`,
        CONTROL_SECRET_KEY: randomBytes(24).toString("hex"),
        PROVISIONING_DATABASE_URL: admin,
        LOCAL_DATA_DIR: dataDir,
        TENANTS_CONFIG_FILE: path.join(dataDir, "private", "tenants.json"),
        REGISTRY_RELOAD_SECONDS: "0",
        SIGNUP_ENABLED: "true",
        SIGNUP_ACCESS_CODE: "pilot-code-1234",
        PLATFORM_HOST: "signup.example.test",
        TENANT_BASE_DOMAIN: "example.test",
        OIDC_ISSUER: "https://login.example.test",
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "provider-secret-value",
        TERMS_VERSION: "2026-09-21",
        BACKUP_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      });
      for (const key of ["LOCAL_MODE", "DATABASE_URL", "BOOTSTRAP_COMPANY_ID"])
        delete process.env[key];
      storage = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const key = decodeURIComponent(
          url.pathname.replace(/^\/backups\/?/, "")
        );
        const chunks: Buffer[] = [];
        req.on("data", c => chunks.push(c));
        req.on("end", () => {
          if (req.method === "PUT") {
            bucket.set(key, { body: Buffer.concat(chunks), at: new Date() });
            return void res.writeHead(200, { ETag: '"x"' }).end();
          }
          if (req.method === "DELETE") {
            bucket.delete(key);
            return void res.writeHead(204).end();
          }
          if (req.method === "GET" && !key) {
            const prefix = url.searchParams.get("prefix") ?? "";
            const items = [...bucket.entries()]
              .filter(([k]) => k.startsWith(prefix))
              .map(
                ([k, v]) =>
                  `<Contents><Key>${k}</Key><LastModified>${v.at.toISOString()}</LastModified><Size>${v.body.length}</Size></Contents>`
              )
              .join("");
            return void res
              .writeHead(200, { "content-type": "application/xml" })
              .end(
                `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`
              );
          }
          const found = bucket.get(key);
          if (!found) return void res.writeHead(404).end();
          res
            .writeHead(200, { "content-length": String(found.body.length) })
            .end(found.body);
        });
      });
      await new Promise<void>(resolve =>
        storage.listen(0, "127.0.0.1", resolve)
      );
      const address = storage.address();
      Object.assign(process.env, {
        BACKUP_S3_ENDPOINT: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`,
        BACKUP_S3_BUCKET: "backups",
        BACKUP_S3_ACCESS_KEY_ID: "id",
        BACKUP_S3_SECRET_ACCESS_KEY: "secret",
        BACKUP_KEEP: "1",
      });
      root = await mysql.createConnection(admin);
      await ensureControlSchema();
      resetTenantRegistryState();
      await loadTenantRegistry();

      // The self-hosted source: password logins, one job, files on its own disk.
      await root.query(`CREATE DATABASE \`${sourceSchema}\``);
      const sourceUrl = `${admin}/${sourceSchema}`;
      await migrateCompanyDatabase(sourceUrl);
      const src = await mysql.createConnection(sourceUrl);
      await src.query(
        "CREATE TABLE local_credentials (userId INT PRIMARY KEY, email VARCHAR(320) NOT NULL UNIQUE, passwordHash VARCHAR(180) NOT NULL)"
      );
      await src.query(
        `INSERT INTO users (openId, name, email, loginMethod, role, accessType, isActive) VALUES
          ('local:owner', 'Source Owner', ?, 'local', 'admin', 'full', true),
          ('local:pm', 'Second Planner', 'pm@source.test', 'local', 'user', 'full', true),
          ('local:hand', 'Field Hand', NULL, 'local', 'user', 'passive', true)`,
        [EMAIL]
      );
      await src.query(
        "INSERT INTO local_credentials VALUES (1, ?, 'salt:hash')",
        [EMAIL]
      );
      await src.query(
        "INSERT INTO projects (name, code) VALUES ('Madison', '25-014')"
      );
      await src.end();
      const sourceData = path.join(dataDir, "source-data");
      await mkdir(path.join(sourceData, "uploads", "docs"), {
        recursive: true,
      });
      await writeFile(
        path.join(sourceData, "uploads", "docs", "s-301.pdf"),
        "drawing bytes"
      );
      await writeFile(path.join(sourceData, "uploads", "odd%name.txt"), "x");
      await writeFile(path.join(sourceData, "session-secret"), "old secret");
      const work = path.join(dataDir, "archive-work");
      await mkdir(work, { recursive: true });
      archive = (
        await createArchive({
          databaseUrl: sourceUrl,
          dataDir: sourceData,
          key: Buffer.from(process.env.BACKUP_ENCRYPTION_KEY!, "base64"),
          workDir: work,
        })
      ).archive;

      // The company the owner already created by signing up, with a proven sign-in.
      const databaseUrl = await createCompanyDatabase(
        admin,
        databaseNameFor(existing),
        { exclusive: true, attempts: 1 }
      );
      made.push(databaseNameFor(existing), databaseNameFor(rehearsal));
      await migrateCompanyDatabase(databaseUrl);
      const c = await mysql.createConnection(databaseUrl);
      await c.query(
        "INSERT INTO users (openId, name, email, loginMethod, role, accessType, isActive) VALUES (?, 'Owner', ?, 'oidc', 'admin', 'full', true)",
        [PROVEN, EMAIL]
      );
      await c.end();
      await insertCompany({
        id: existing,
        name: "Existing Co",
        hosts: [`${existing}.example.test`],
        storageRoot: path.join(dataDir, "companies", existing),
        config: {
          databaseUrl,
          env: {
            APP_ID: `steelbuild-${existing}`,
            SESSION_SECRET: randomBytes(48).toString("base64url"),
            OIDC_ISSUER: "https://login.example.test",
            OIDC_CLIENT_ID: "client",
            OIDC_CLIENT_SECRET: "provider-secret-value",
          },
        },
        plan: "team",
        subscriptionStatus: "active",
        billingEmail: EMAIL,
      });
      await updateCompanyBilling(existing, { seats: 3 });
    }, 180_000);

    afterAll(async () => {
      await closeTenantDatabases().catch(() => undefined);
      await closeControlPool().catch(() => undefined);
      for (const name of [...made, controlSchema]) {
        await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
        await root.query("DROP USER IF EXISTS ?@'%'", [name]);
      }
      await root.end();
      await new Promise(resolve => storage.close(resolve));
      await rm(dataDir, { recursive: true, force: true });
      for (const key of Object.keys(process.env))
        if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    });

    it("refuses an address that is not a proven administrator, leaving nothing behind", async () => {
      await expect(
        importBackup({
          companyId: rehearsal,
          adminEmail: "stranger@source.test",
          adminFrom: existing,
          source: { file: archive },
        })
      ).rejects.toThrow(/not a signed-in administrator/);
      await expect(
        importBackup({
          companyId: rehearsal,
          adminEmail: EMAIL,
          source: { file: archive },
        })
      ).rejects.toThrow(/--admin-from/);
      expect(await getCompanyAccount(rehearsal)).toBeNull();
      const [rows] = await root.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?",
        [databaseNameFor(rehearsal)]
      );
      expect(rows).toHaveLength(0);
    });

    it("creates a rehearsal company from the backup", async () => {
      const report = await importBackup({
        companyId: rehearsal,
        name: "Rehearsal",
        adminEmail: EMAIL,
        adminFrom: existing,
        source: { file: archive },
      });
      expect(report).toMatchObject({
        mode: "created",
        files: { copied: 1, skipped: ["odd%name.txt"] },
        admin: { userId: 1, email: EMAIL },
        needInvitation: ["Second Planner <pm@source.test>"],
      });
      expect(report.counts.projects).toBe(1);
      expect(report.counts.users).toBe(3);
      const account = await getCompanyAccount(rehearsal);
      expect(account).toMatchObject({ plan: "internal", status: "active" });
      const config = await readCompanyConfig(rehearsal);
      expect(config!.hosts).toEqual([`${rehearsal}.example.test`]);
      expect(
        await readFile(
          path.join(config!.storageRoot, "docs", "s-301.pdf"),
          "utf8"
        )
      ).toBe("drawing bytes");
      // The old site's session secret stays behind.
      await expect(
        readFile(path.join(config!.storageRoot, "session-secret"))
      ).rejects.toThrow();
      await inCompany(rehearsal, async c => {
        const [users] = await c.query<mysql.RowDataPacket[]>(
          "SELECT openId, loginMethod FROM users WHERE id = 1"
        );
        expect(users[0]).toMatchObject({ openId: PROVEN, loginMethod: "oidc" });
        const [audit] = await c.query<mysql.RowDataPacket[]>(
          "SELECT operatorName, action, openId FROM tenant_membership_audit"
        );
        expect(audit).toEqual([
          expect.objectContaining({
            operatorName: "import-backup",
            action: "grant",
            openId: PROVEN,
          }),
        ]);
      });
      // The running server admits the new company on its next registry refresh.
      const reloaded = await reloadTenants();
      expect(reloaded.rejected).not.toContain(rehearsal);
      await expect(
        importBackup({
          companyId: rehearsal,
          adminEmail: EMAIL,
          adminFrom: existing,
          source: { file: archive },
        })
      ).rejects.toThrow(/already exists/);
    }, 180_000);

    it("restores over the owner's empty company, keeping its billing state", async () => {
      const before = await readCompanyConfig(existing);
      await mkdir(before!.storageRoot, { recursive: true });
      await writeFile(path.join(before!.storageRoot, "stray.txt"), "old");
      const report = await importBackup({
        companyId: existing,
        adminEmail: EMAIL,
        replace: true,
        source: { file: archive },
      });
      expect(report).toMatchObject({ mode: "replaced", admin: { userId: 1 } });
      expect(await getCompanyAccount(existing)).toMatchObject({
        plan: "team",
        seats: 3,
        status: "active",
      });
      const after = await readCompanyConfig(existing);
      expect(after!.hosts).toEqual(before!.hosts);
      expect(after!.config.databaseUrl).toBe(before!.config.databaseUrl);
      await expect(
        readFile(path.join(after!.storageRoot, "stray.txt"))
      ).rejects.toThrow();
      expect(
        await readFile(
          path.join(after!.storageRoot, "docs", "s-301.pdf"),
          "utf8"
        )
      ).toBe("drawing bytes");
      await inCompany(existing, async c => {
        const [jobs] = await c.query<mysql.RowDataPacket[]>(
          "SELECT code FROM projects"
        );
        expect(jobs).toEqual([expect.objectContaining({ code: "25-014" })]);
        const [users] = await c.query<mysql.RowDataPacket[]>(
          "SELECT openId FROM users WHERE role = 'admin'"
        );
        expect(users).toEqual([expect.objectContaining({ openId: PROVEN })]);
      });
      const [marks] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM control_meta WHERE k = ?",
        [`import:${existing}`]
      );
      expect(marks).toHaveLength(0);
      const reloaded = await reloadTenants();
      expect(reloaded.rejected).not.toContain(existing);
      // It now holds real work, so a second replace is refused.
      await expect(
        importBackup({
          companyId: existing,
          adminEmail: EMAIL,
          replace: true,
          source: { file: archive },
        })
      ).rejects.toThrow(/refusing to replace real work/);
    }, 180_000);

    it("backs up every company and the registry, each in its own folder", async () => {
      // A self-hosted site sharing the bucket must never be listed or pruned from here.
      bucket.set("steelbuild/backup-2026-01-01T00-00-00-000Z.sbbk", {
        body: Buffer.from("someone else's"),
        at: new Date(),
      });
      const config = sharedBackupConfig()!;
      expect(config).toMatchObject({ intervalDays: 1, keep: 1 });
      const first = await runSharedBackups(config);
      expect(first.map(r => r.id).sort()).toEqual(
        [existing, rehearsal, "control"].sort()
      );
      expect(first.every(r => r.uploaded && !r.error)).toBe(true);
      // Fresh archives exist, so the next hourly pass uploads nothing.
      const second = await runSharedBackups(config);
      expect(second.every(r => !r.uploaded && !r.error && r.newestAt)).toBe(
        true
      );
      // A forced run replaces the single kept archive of that company only.
      await new Promise(resolve => setTimeout(resolve, 5));
      const forced = await runSharedBackups(config, {
        force: true,
        only: existing,
      });
      expect(forced).toHaveLength(1);
      const keys = [...bucket.keys()];
      expect(
        keys.filter(k => k.startsWith(companyPrefix(existing)))
      ).toHaveLength(1);
      expect(
        keys.filter(k => k.startsWith(companyPrefix(rehearsal)))
      ).toHaveLength(1);
      expect(keys.filter(k => k.startsWith(CONTROL_PREFIX))).toHaveLength(1);
      expect(keys).toContain("steelbuild/backup-2026-01-01T00-00-00-000Z.sbbk");
    }, 180_000);

    it("restores a company from its own backup", async () => {
      await inCompany(existing, c =>
        c.query(
          "INSERT INTO projects (name, code) VALUES ('Mistake', '99-999')"
        )
      );
      const config = await readCompanyConfig(existing);
      await rm(path.join(config!.storageRoot, "docs", "s-301.pdf"));
      // Without the explicit flag, real work is never discarded.
      await expect(
        importBackup({
          companyId: existing,
          adminEmail: EMAIL,
          replace: true,
          source: { latestOf: existing },
        })
      ).rejects.toThrow(/refusing to replace real work/);
      const report = await importBackup({
        companyId: existing,
        adminEmail: EMAIL,
        replace: true,
        discardCurrentWork: true,
        source: { latestOf: existing },
      });
      expect(report).toMatchObject({ mode: "replaced", files: { copied: 1 } });
      expect(report.counts.projects).toBe(1);
      expect(
        await readFile(
          path.join(config!.storageRoot, "docs", "s-301.pdf"),
          "utf8"
        )
      ).toBe("drawing bytes");
      await inCompany(existing, async c => {
        const [users] = await c.query<mysql.RowDataPacket[]>(
          "SELECT openId FROM users WHERE role = 'admin'"
        );
        expect(users).toEqual([expect.objectContaining({ openId: PROVEN })]);
        // No second re-link record: the backup already held the provider identity.
        const [audit] = await c.query<mysql.RowDataPacket[]>(
          "SELECT COUNT(*) AS n FROM tenant_membership_audit"
        );
        expect(Number(audit[0].n)).toBe(1);
      });
      expect(await getCompanyAccount(existing)).toMatchObject({
        plan: "team",
        status: "active",
      });
      // The registry archive is refused as a company.
      const controlKey = [...bucket.keys()].find(k =>
        k.startsWith(CONTROL_PREFIX)
      )!;
      await expect(
        importBackup({
          companyId: existing,
          adminEmail: EMAIL,
          replace: true,
          source: { key: controlKey },
        })
      ).rejects.toThrow(/company registry/);
    }, 180_000);
  }
);
