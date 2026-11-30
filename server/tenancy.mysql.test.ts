import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import express from "express";
import { createServer, request as httpRequest, type Server } from "node:http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { unzipSync, strFromU8 } from "fflate";
import {
  configuredTenants,
  runWithTenant,
  tenantMiddleware,
  type Tenant,
} from "./tenancy";
import { validateSharedHostingStartup } from "./tenantStartup";
import { db, closeTenantDatabases } from "./db";
import { appRouter, type AppRouter } from "./routers";
import { createContext } from "./_core/context";
import { sdk } from "./_core/sdk";
import { COOKIE_NAME } from "../shared/const";
import { registerStorageProxy } from "./_core/storageProxy";
import { registerExportRoutes } from "./exportRoutes";
import { createApiV2Router } from "./api/v2";
import { ensureBootstrap } from "./bootstrap";
import { privateStoragePut } from "./privateStorage";
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
// Node's browser-compatible fetch may rewrite Host. Use actual HTTP authority for virtual-host tests.
const wireFetch = async (
  url: string,
  init: RequestInit = {}
): Promise<Response> =>
  new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: init.method || "GET",
        headers: Object.fromEntries(new Headers(init.headers).entries()),
      },
      res => {
        const parts: Buffer[] = [];
        res.on("data", p => parts.push(p));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(parts), {
              status: res.statusCode,
              headers: res.headers as Record<string, string>,
            })
          )
        );
      }
    );
    req.on("error", reject);
    if (init.body) req.write(init.body);
    req.end();
  });
(enabled ? describe : describe.skip)(
  "shared hosting real HTTP / MySQL customer isolation",
  () => {
    let root: mysql.Connection, folder: string, server: Server, origin: string;
    let tenants: Tenant[], cookies: string[];
    const names: string[] = [];
    const admins: mysql.Connection[] = [];
    const client = (index: number, cookie = cookies[index]) =>
      createTRPCProxyClient<AppRouter>({
        links: [
          httpBatchLink({
            url: origin + "/api/trpc",
            transformer: superjson,
            fetch: (url, init) => wireFetch(String(url), init),
            headers: {
              host: tenants[index].hosts[0],
              cookie: `${COOKIE_NAME}=${cookie}`,
            },
          }),
        ],
      });
    const request = (
      index: number,
      url: string,
      cookie = cookies[index],
      extra: Record<string, string> = {}
    ) =>
      wireFetch(origin + url, {
        headers: {
          host: tenants[index].hosts[0],
          cookie: `${COOKIE_NAME}=${cookie}`,
          ...extra,
        },
      });
    beforeAll(async () => {
      root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL!);
      folder = await mkdtemp(path.join(tmpdir(), "keystone-tenancy-"));
      const stamp = Date.now().toString(36) + process.pid.toString(36);
      const configured = [];
      for (const label of ["alpha", "beta"]) {
        const name = `ks${stamp}${label}`;
        names.push(name);
        const password = randomBytes(24).toString("hex");
        await root.query(`CREATE DATABASE \`${name}\``);
        await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [
          password,
        ]);
        await root.query(
          `GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`
        );
        const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
        const connection = await mysql.createConnection(databaseUrl);
        admins.push(connection);
        await migrate(drizzle(connection), { migrationsFolder: "./drizzle" });
        await connection.query(
          "INSERT INTO users(id,openId,name,email,role,accessType,isActive) VALUES(1,'same-provider-admin',?,'fixture@example.invalid','admin','full',true),(2,'same-provider-worker',?,'worker@example.invalid','user','full',true)",
          [`${label} administrator`, `${label} worker`]
        );
        await connection.query(
          "INSERT INTO projects(id,code,name,state,managerId) VALUES(1,? ,?,'active',1)",
          [label, `${label} confidential project`]
        );
        await connection.query(
          "INSERT INTO documents(id,projectId,name) VALUES(1,1,?)",
          [`${label} confidential document`]
        );
        await connection.query(
          "INSERT INTO document_versions(documentId,revision,fileKey,url,fileName) VALUES(1,'0','documents/1/collision.txt','/manus-storage/documents/1/collision.txt','collision.txt')"
        );
        await connection.query(
          "INSERT INTO settings(`key`,value) VALUES('company_profile',JSON_OBJECT('name',?))",
          [`${label} company`]
        );
        const storageRoot = path.join(folder, label);
        await mkdir(storageRoot);
        configured.push({
          id: label,
          hosts: [`${label}.example.test`],
          databaseUrl,
          storageRoot,
          env: {
            MANUS_PROJECT_ID: "shared-fixture-provider",
            MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
          },
        });
      }
      const configPath = path.join(folder, "private-registry.json");
      await writeFile(configPath, JSON.stringify(configured), { mode: 0o600 });
      vi.stubEnv("SHARED_HOSTING", "true");
      vi.stubEnv("LOCAL_MODE", "false");
      vi.stubEnv("TENANTS_CONFIG_FILE", configPath);
      tenants = configuredTenants();
      await validateSharedHostingStartup();
      cookies = [];
      for (const tenant of tenants)
        await runWithTenant(tenant, async () => {
          await ensureBootstrap();
          await privateStoragePut(
            "documents/1/collision.txt",
            `${tenant.id} private bytes`
          );
          cookies.push(await sdk.createSessionToken("same-provider-admin"));
        });
      const app = express();
      app.use(tenantMiddleware);
      app.use(express.json());
      registerStorageProxy(app);
      registerExportRoutes(app);
      app.use("/api/v2", createApiV2Router());
      app.use(
        "/api/trpc",
        createExpressMiddleware({ router: appRouter, createContext })
      );
      server = createServer(app);
      await new Promise<void>(resolve =>
        server.listen(0, "127.0.0.1", resolve)
      );
      origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    }, 120_000);
    afterAll(async () => {
      if (server)
        await new Promise<void>(resolve => server.close(() => resolve()));
      await closeTenantDatabases();
      for (const c of admins) await c.end();
      if (root) {
        for (const name of names) {
          await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
          await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
        }
        await root.end();
      }
      vi.unstubAllEnvs();
      if (folder) await rm(folder, { recursive: true, force: true });
    });
    it("isolates concurrent same-ID project reads, search, branding and admin lists", async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          client(i % 2).projects.list.query()
        )
      );
      results.forEach((rows, i) => {
        expect(rows.map(r => r.name)).toEqual([
          `${tenants[i % 2].id} confidential project`,
        ]);
      });
      expect(await client(0).projects.list.query({ search: "beta" })).toEqual(
        []
      );
      expect(
        (await client(0).admin.users.list.query()).every(
          u => !u.name?.includes("beta")
        )
      ).toBe(true);
      expect((await client(0).company.profile.query()).name).toBe(
        "alpha company"
      );
      expect((await client(1).company.profile.query()).name).toBe(
        "beta company"
      );
    });
    it("rejects cross-company cookie replay, unknown Host and mutation Origin spoofing", async () => {
      await expect(
        client(1, cookies[0]).admin.users.list.query()
      ).rejects.toThrow();
      const unknown = await wireFetch(origin + "/api/trpc/auth.me", {
        headers: {
          host: "unknown.example.test",
          "x-forwarded-host": tenants[0].hosts[0],
        },
      });
      expect(unknown.status).toBe(421);
      const spoof = await wireFetch(origin + "/api/trpc/auth.logout", {
        method: "POST",
        headers: {
          host: tenants[0].hosts[0],
          origin: "https://beta.example.test",
          "content-type": "application/json",
          cookie: `${COOKIE_NAME}=${cookies[0]}`,
        },
        body: "{}",
      });
      expect(spoof.status).toBe(403);
      const ignored = await request(0, "/api/trpc/auth.me", cookies[0], {
        "x-tenant-id": "beta",
      });
      expect(await ignored.text()).toContain("alpha administrator");
    });
    it("ordinary members cannot replay their sessions into another company or export data", async () => {
      const token = await runWithTenant(tenants[0], () =>
        sdk.createSessionToken("same-provider-worker")
      );
      expect((await client(0, token).auth.me.query())?.name).toBe(
        "alpha worker"
      );
      expect(await client(1, token).auth.me.query()).toBeNull();
      await expect(
        client(1, token).admin.users.update.mutate({ id: 1, name: "forbidden" })
      ).rejects.toThrow();
      expect(
        (await request(1, "/manus-storage/documents/1/collision.txt", token))
          .status
      ).toBe(401);
      expect((await request(0, "/api/admin/export.zip", token)).status).toBe(
        403
      );
    });
    it("keeps administrator mutations and API credentials in the issuing company", async () => {
      await client(0).admin.users.update.mutate({
        id: 2,
        name: "Alpha changed only",
        isAdmin: true,
      });
      const [b] = await admins[1].query<mysql.RowDataPacket[]>(
        "SELECT name,role FROM users WHERE id=2"
      );
      expect(b[0]).toMatchObject({ name: "beta worker", role: "user" });
      const { token } = await client(0).integration.createToken.mutate({
        name: "synthetic token",
      });
      const a = await request(0, "/api/v2/jobs", "", {
        authorization: `Bearer ${token}`,
      });
      expect(a.status).toBe(200);
      expect(await a.text()).toContain("alpha confidential project");
      expect(
        (
          await request(1, "/api/v2/jobs", "", {
            authorization: `Bearer ${token}`,
          })
        ).status
      ).toBe(401);
    });
    it("downloads only tenant-private bytes despite identical paths, and rejects other-company sessions", async () => {
      for (const i of [0, 1]) {
        const res = await request(
          i,
          "/manus-storage/documents/1/collision.txt"
        );
        expect(res.status).toBe(200);
        expect(await res.text()).toBe(`${tenants[i].id} private bytes`);
      }
      expect(
        (
          await request(
            1,
            "/manus-storage/documents/1/collision.txt?sig=forged",
            cookies[0]
          )
        ).status
      ).toBe(401);
      expect(
        (await request(0, "/manus-storage/documents/1/collision.txt", ""))
          .status
      ).toBe(401);
    });
    it("exports only the current company and denies cross-company export replay", async () => {
      const result = await request(0, "/api/admin/export.zip");
      expect(result.status).toBe(200);
      const files = unzipSync(new Uint8Array(await result.arrayBuffer()));
      const content = Object.values(files).map(strFromU8).join("\n");
      expect(content).toContain("alpha confidential project");
      expect(content).not.toContain("beta confidential");
      expect(
        (await request(1, "/api/admin/export.zip", cookies[0])).status
      ).toBe(401);
    });
    it("rejects membership revocation immediately and fails closed without tenant context", async () => {
      await admins[0].query("UPDATE users SET isActive=false WHERE id=1");
      await expect(client(0).projects.list.query()).rejects.toThrow();
      expect(
        (await request(0, "/manus-storage/documents/1/collision.txt")).status
      ).toBe(401);
      expect(await client(1).projects.list.query()).toHaveLength(1);
      await expect(db()).rejects.toThrow("Company context");
    });
    it("database grants prevent direct cross-schema SQL even if a query is mis-scoped", async () => {
      await expect(
        admins[0].query(`SELECT * FROM \`${names[1]}\`.users`)
      ).rejects.toThrow();
      await expect(
        admins[1].query(
          `UPDATE \`${names[0]}\`.users SET name='forbidden' WHERE id=2`
        )
      ).rejects.toThrow();
    });
  }
);
