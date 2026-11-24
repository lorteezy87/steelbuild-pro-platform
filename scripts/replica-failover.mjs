// Real built-server smoke; explicitly disposable MySQL only. Never uses an existing company DB.
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { wire } from "./customer-load-wire.mjs";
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
const children = [];
let serverLog = "";
const results = [];
const processes = [];
const origins = ["http://127.0.0.1:3117", "http://127.0.0.1:3118"];
const origin = origins[0];
const mark = name => {
  results.push({ name, status: "passed" });
  console.log("PASS " + name);
};
try {
  for (const endpoint of origins) {
    let occupied = false;
    try {
      await wire(endpoint);
      occupied = true;
    } catch {}
    assert.equal(occupied, false, `Leave ${endpoint} free`);
  }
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
  const start = async node => {
    const child = spawn(process.execPath, ["dist/index.js"], {
      windowsHide: true,
      env: {
        ...process.env,
        SHARED_HOSTING: "true",
        LOCAL_MODE: "false",
        NODE_ENV: "production",
        TENANTS_CONFIG_FILE: registry,
        DATABASE_URL: "invalid-unused-global",
        PORT: String(3117 + node),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children[node] = child;
    processes.push({
      node,
      pid: child.pid,
      startedAt: new Date().toISOString(),
    });
    child.stdout.on("data", b => (serverLog += `[node${node}] ${b}`));
    child.stderr.on("data", b => (serverLog += `[node${node}] ${b}`));
    for (let i = 0; i < 100; i++) {
      try {
        if (
          (
            await wire(origins[node] + "/api/health", {
              headers: { host: tenants[0].hosts[0] },
            })
          ).status === 200
        )
          return;
      } catch {}
      if (child.exitCode !== null) break;
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error(`Node ${node} failed startup`);
  };
  const stop = async node => {
    const child = children[node];
    if (child && child.exitCode === null && child.signalCode === null) {
      const ended = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGKILL");
      await ended;
    }
  };
  await start(0);
  await start(1);
  assert.notEqual(children[0].pid, children[1].pid);
  mark("two distinct production OS processes started");
  const api = (i, token = tokens[i], node = 0) =>
    createTRPCProxyClient({
      links: [
        httpBatchLink({
          url: origins[node] + "/api/trpc",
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
  const own = await wire(origins[1] + logoUrl, {
    headers: {
      host: tenants[0].hosts[0],
      authorization: `Bearer ${tokens[0]}`,
    },
  });
  assert.equal(own.status, 200);
  assert.equal(Buffer.from(await own.arrayBuffer()).toString("base64"), png);
  assert.equal(
    (
      await wire(origins[1] + logoUrl, {
        headers: {
          host: tenants[1].hosts[0],
          authorization: `Bearer ${tokens[1]}`,
        },
      })
    ).status,
    404
  );
  mark("real private upload/download stays in issuing company");
  const mutation = {
    operationId: randomUUID(),
    projectId: 1,
    reportDate: "2026-11-09",
    workPerformed: "replica failover receipt",
    crew: [],
    equipment: [],
    progress: [],
  };
  const replies = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      api(0, tokens[0], i % 2).daily.save.mutate(mutation)
    )
  );
  for (const reply of replies) assert.deepEqual(reply, replies[0]);
  const sql = await mysql.createConnection(tenants[0].databaseUrl);
  try {
    const counts = async () => {
      const [reports] = await sql.query("SELECT COUNT(*) n FROM daily_reports");
      const [receipts] = await sql.query(
        "SELECT COUNT(*) n FROM offline_operation_receipts WHERE operationId=?",
        [mutation.operationId]
      );
      assert.equal(reports[0].n, 1);
      assert.equal(receipts[0].n, 1);
    };
    await counts();
    mark(
      "12 concurrent stable operation retries across replicas produce one report and receipt"
    );
    const deadPid = children[0].pid;
    await stop(0);
    assert.deepEqual(
      await api(0, tokens[0], 1).daily.save.mutate(mutation),
      replies[0]
    );
    await counts();
    mark("surviving replica replays committed response after peer hard kill");
    await start(0);
    assert.notEqual(children[0].pid, deadPid);
    assert.deepEqual(await api(0).daily.save.mutate(mutation), replies[0]);
    await counts();
    mark(
      "restarted replica replays same durable receipt without duplicate rows"
    );
    await sql.query(
      "INSERT INTO users(id,openId,name,role,accessType) VALUES(2,'synthetic-member','Member','user','full')"
    );
    await sql.query(
      "INSERT INTO security_roles(id,`key`,name) VALUES(900,'replica_member','Replica member')"
    );
    await sql.query(
      "INSERT INTO role_privileges(roleId,privilege,effect) VALUES(900,'project.view','grant')"
    );
    await sql.query(
      "INSERT INTO role_assignments(userId,roleId,scopeType) VALUES(2,900,'global')"
    );
    const member = await new SignJWT({
      openId: "synthetic-member",
      appId: tenants[0].env.MANUS_PROJECT_ID,
      name: "Member",
      tenantId: "alpha",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("keystone-shared")
      .setAudience("keystone:alpha")
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(tenants[0].env.MANUS_JWT_SECRET));
    for (const node of [0, 1])
      await api(0, member, node).daily.list.query({ projectId: 1 });
    await sql.query(
      "UPDATE role_privileges SET effect='deny' WHERE roleId=900 AND privilege='project.view'"
    );
    for (const node of [0, 1])
      await assert.rejects(
        api(0, member, node).daily.list.query({ projectId: 1 }),
        e => e.data?.code === "FORBIDDEN"
      );
    mark(
      "warm replicas immediately deny next request after SQL role privilege revocation"
    );
    await sql.query("UPDATE users SET isActive=0 WHERE id=2");
    for (const node of [0, 1])
      await assert.rejects(api(0, member, node).projects.list.query());
    mark(
      "membership revocation enforced by both replicas with existing signed session"
    );
  } finally {
    await sql.end();
  }
  await writeFile(
    path.join(evidence, "REPLICA_FAILOVER_RESULTS.json"),
    JSON.stringify(
      {
        results,
        processes,
        scope:
          "Two actual production Node OS processes on one machine; real dedicated MySQL; shared private filesystem; synthetic signed sessions. Not remote hosts, load balancer, network partition or mid-transaction kill testing.",
      },
      null,
      2
    )
  );
} finally {
  for (const child of children)
    if (child && child.exitCode === null && child.signalCode === null) {
      const ended = new Promise(resolve => child.once("exit", resolve));
      child.kill("SIGKILL");
      await ended;
    }
  await writeFile(path.join(evidence, "replica-servers.log"), serverLog);
  for (const name of names) {
    await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
  }
  await root.end();
  await rm(folder, { recursive: true, force: true });
}
