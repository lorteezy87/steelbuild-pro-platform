// Real built-server smoke; explicitly disposable MySQL only. Never uses an existing company DB.
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { SignJWT } from "jose";
import assert from "node:assert/strict";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
if (process.env.POSTING_TEST_MYSQL !== "mysql://root@127.0.0.1:33079")
  throw new Error("Dedicated disposable MySQL opt-in required");
const evidence = path.resolve(process.argv[2] || "../shared-host-evidence");
await mkdir(evidence, { recursive: true });
const folder = await mkdtemp(path.join(tmpdir(), "keystone-shared-smoke-"));
const root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL),
  names = [],
  tenants = [],
  tokens = [];
let child;
let serverLog = "";
const results = [];
const wire = (url, init = {}) =>
  new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: init.method || "GET",
        headers: Object.fromEntries(new Headers(init.headers).entries()),
      },
      res => {
        const parts = [];
        res.on("data", p => parts.push(p));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(parts), {
              status: res.statusCode,
              headers: res.headers,
            })
          )
        );
      }
    );
    req.on("error", reject);
    if (init.body) req.write(init.body);
    req.end();
  });
const origin = "http://127.0.0.1:3112";
const mark = name => {
  results.push({ name, status: "passed" });
  console.log("PASS " + name);
};
try {
  let occupied = false;
  try {
    await wire(origin);
    occupied = true;
  } catch {}
  assert.equal(occupied, false, "Leave loopback port3112 free");
  for (const label of ["alpha", "beta"]) {
    const name = `kssmoke${Date.now().toString(36)}${label}`,
      password = randomBytes(24).toString("hex");
    names.push(name);
    await root.query(`CREATE DATABASE \`${name}\``);
    await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [password]);
    await root.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`);
    const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`;
    const connection = await mysql.createConnection(databaseUrl);
    try {
      await migrate(drizzle(connection), { migrationsFolder: "./drizzle" });
      await connection.query(
        "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'synthetic-shared-admin',?,'admin','full')",
        [`${label} administrator`]
      );
      await connection.query(
        "INSERT INTO projects(id,name,managerId,state) VALUES(1,?,1,'active')",
        [`${label} private project`]
      );
    } finally {
      await connection.end();
    }
    const tenant = {
      id: label,
      hosts: [`${label}.example.test`],
      databaseUrl,
      storageRoot: path.join(folder, label),
      env: {
        MANUS_PROJECT_ID: `fixture-${label}`,
        MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
      },
    };
    tenants.push(tenant);
    tokens.push(
      await new SignJWT({
        openId: "synthetic-shared-admin",
        appId: tenant.env.MANUS_PROJECT_ID,
        name: "Synthetic admin",
        tenantId: label,
      })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("keystone-shared")
        .setAudience(`keystone:${label}`)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(new TextEncoder().encode(tenant.env.MANUS_JWT_SECRET))
    );
  }
  const registry = path.join(folder, "registry.json");
  await writeFile(registry, JSON.stringify(tenants), { mode: 0o600 });
  child = spawn(process.execPath, ["dist/index.js"], {
    windowsHide: true,
    env: {
      ...process.env,
      SHARED_HOSTING: "true",
      LOCAL_MODE: "false",
      NODE_ENV: "production",
      TENANTS_CONFIG_FILE: registry,
      DATABASE_URL: "invalid-unused-global",
      PORT: "3112",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", b => (serverLog += b));
  child.stderr.on("data", b => (serverLog += b));
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await wire(origin + "/api/health", {
        headers: { host: tenants[0].hosts[0] },
      });
      if (res.status === 200) {
        ready = true;
        break;
      }
    } catch {}
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 200));
  }
  assert.ok(
    ready,
    "Built shared server starts with scoped grants and migrated databases"
  );
  mark("built shared server startup and database grant checks");
  const api = (i, token = tokens[i]) =>
    createTRPCProxyClient({
      links: [
        httpBatchLink({
          url: origin + "/api/trpc",
          transformer: superjson,
          fetch: (url, init) => wire(String(url), init),
          headers: {
            host: tenants[i].hosts[0],
            authorization: `Bearer ${token}`,
          },
        }),
      ],
    });
  for (const i of [0, 1]) {
    const rows = await api(i).projects.list.query();
    assert.deepEqual(
      rows.map(r => r.name),
      [`${tenants[i].id} private project`]
    );
    const config = await wire(origin + "/api/platform/config.js", {
      headers: { host: tenants[i].hosts[0] },
    });
    const text = await config.text();
    assert.ok(text.includes(`fixture-${tenants[i].id}`));
    assert.ok(!text.includes(tenants[i].env.MANUS_JWT_SECRET));
  }
  mark(
    "same-process tenant routing, business reads and public config without secret disclosure"
  );
  await assert.rejects(api(1, tokens[0]).projects.list.query());
  assert.equal(
    (
      await wire(origin + "/api/health", {
        headers: { host: "unknown.example.test" },
      })
    ).status,
    421
  );
  mark("cross-company session and unknown host denied");
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6wAAAABJRU5ErkJggg==";
  const { logoUrl } = await api(0).company.uploadLogo.mutate({
    fileName: "fixture.png",
    mimeType: "image/png",
    base64: png,
  });
  const own = await wire(origin + logoUrl, {
    headers: {
      host: tenants[0].hosts[0],
      authorization: `Bearer ${tokens[0]}`,
    },
  });
  assert.equal(own.status, 200);
  assert.equal(Buffer.from(await own.arrayBuffer()).toString("base64"), png);
  assert.equal(
    (
      await wire(origin + logoUrl, {
        headers: {
          host: tenants[1].hosts[0],
          authorization: `Bearer ${tokens[1]}`,
        },
      })
    ).status,
    404
  );
  mark("real private upload/download stays in issuing company");
  await writeFile(
    path.join(evidence, "BUILT_SHARED_SERVER_RESULTS.json"),
    JSON.stringify(
      {
        results,
        scope:
          "Actual production build/server startup, real MySQL and private disk; synthetic signed sessions, not live provider OAuth or TLS",
      },
      null,
      2
    )
  );
} finally {
  if (child && child.exitCode === null) {
    const ended = new Promise(resolve => child.once("exit", resolve));
    child.kill();
    await ended;
  }
  await writeFile(path.join(evidence, "built-shared-server.log"), serverLog);
  for (const name of names) {
    await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
  }
  await root.end();
  await rm(folder, { recursive: true, force: true });
}
