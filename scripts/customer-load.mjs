// Synthetic capacity probe only. Never point at customer databases.
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdtemp, writeFile, readFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { wire } from "./customer-load-wire.mjs";
import { SignJWT } from "jose";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createTRPCProxyClient, httpLink } from "@trpc/client";
import superjson from "superjson";
import {
  requestMemory,
  trend,
  stopChild,
  fields as memoryFields,
} from "./memory-probe.mjs";
if (process.env.POSTING_TEST_MYSQL !== "mysql://root@127.0.0.1:33079")
  throw Error("Requires dedicated disposable loopback MySQL on 33079");
const evidence = path.resolve(
  process.argv[2] || "../round7-review/logs/customer-load-long"
);
await mkdir(evidence, { recursive: true });
const bounded = (key, fallback, min, max) => {
  const n = Number(process.env[key] ?? fallback);
  if (!Number.isInteger(n) || n < min || n > max)
    throw Error(`${key} must be integer ${min}..${max}`);
  return n;
};
const durationSeconds = bounded("LOAD_DURATION_SECONDS", 1800, 10, 1800);
const idleSeconds = bounded("LOAD_IDLE_SECONDS", 120, 0, 300);
const count = 100000,
  companies = 5,
  readers = bounded("LOAD_READERS", 10, 1, 20),
  iterations = bounded(
    "LOAD_ITERATIONS",
    Math.round(durationSeconds * 2.5),
    6,
    5000
  ),
  writes = bounded("LOAD_WRITES", 30, 1, 60),
  origin = "http://127.0.0.1:3116";
const loadAbort = new AbortController();
let completedReaders = 0;
const pace = async (start, n, total) => {
  const deadline = start + (durationSeconds * 1000 * n) / total;
  for (
    let delay = deadline - performance.now();
    delay > 0;
    delay = deadline - performance.now()
  )
    await sleep(Math.ceil(delay), undefined, { signal: loadAbort.signal });
  if (loadAbort.signal.aborted) throw loadAbort.signal.reason;
};
const testSecrets = [];
const safeText = value =>
  testSecrets.reduce(
    (text, secret) => text.split(secret).join("[REDACTED]"),
    String(value ?? "")
  );
const safeError = error => ({
  name: String(error?.name || "Error"),
  code: typeof error?.code === "string" ? safeText(error.code) : undefined,
  message: safeText(error?.message),
  stack: safeText(error?.stack),
  ...(error?.cause
    ? {
        cause: {
          name: String(error.cause.name || "Error"),
          code: safeText(error.cause.code),
          message: safeText(error.cause.message),
        },
      }
    : {}),
});
const folder = await mkdtemp(path.join(os.tmpdir(), "keystone-load-")),
  root = await mysql.createConnection(process.env.POSTING_TEST_MYSQL),
  tenants = [],
  tokens = [],
  names = [],
  samples = [],
  checks = [];
let child,
  serverLog = "",
  failure,
  workingSetPeak = 0,
  loadStartedAt,
  memoryTimer;
const diagnosticSamples = [],
  memorySamples = [],
  memoryPending = new Set(),
  execFileAsync = promisify(execFile),
  serverLogLimit = 2 * 1024 * 1024;
let serverLogBytes = 0,
  serverLogTruncated = false;
function captureLog(b) {
  const remaining = serverLogLimit - serverLogBytes;
  if (remaining > 0) {
    const kept = b.subarray(0, remaining);
    serverLog += kept.toString();
    serverLogBytes += kept.length;
  }
  if (b.length > remaining) serverLogTruncated = true;
}
const result = {
  scope:
    "SYNTHETIC local production-build test; not customer traffic, production sizing or an SLA",
  dataset: {
    companies,
    modelHistoryEventsPerCompany: count,
    productionEventsPerCompany: count,
    totalEvents: companies * count * 2,
  },
  configuration: {
    readers,
    writers: companies,
    iterationsPerReader: iterations,
    writesPerCompany: writes,
    maxConcurrentRequests: readers + companies * 2,
    requestTimeoutMs: 15000,
    memorySampleIntervalSeconds: 30,
    idleObservationSeconds: idleSeconds,
    memorySampleLimit: 100,
    syntheticTokenTtl: "2h",
    forcedGcDuringMeasuredTraffic: false,
    latencyIntervalSeconds: 30,
    serverLogLimitBytes: serverLogLimit,
    offeredReaderRequestsPerSecond: (readers * iterations) / durationSeconds,
    offeredTotalRequestsPerSecond:
      (readers * (iterations + Math.ceil(iterations / 30)) +
        companies * writes * 2) /
      durationSeconds,
  },
  machine: {
    platform: os.platform(),
    release: os.release(),
    node: process.version,
    cpu: os.cpus()[0]?.model,
    logicalCpus: os.cpus().length,
    totalMemoryBytes: os.totalmem(),
    freeMemoryBefore: os.freemem(),
  },
  targets: {
    p95Ms: 1000,
    p99Ms: 2000,
    unexpectedErrors: 0,
    note: "Engineering test targets, not supported customer capacity guarantees",
  },
  checks,
};
const api = (i, token = tokens[i]) =>
  createTRPCProxyClient({
    links: [
      httpLink({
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
async function measured(kind, fn) {
  const start = performance.now();
  try {
    const value = await fn();
    samples.push({
      kind,
      startedAtSeconds:
        loadStartedAt === undefined ? null : (start - loadStartedAt) / 1000,
      ms: performance.now() - start,
      ok: true,
    });
    return value;
  } catch (e) {
    console.error(
      "Unexpected request failure",
      kind,
      JSON.stringify(safeError(e))
    );
    failure ??= e;
    loadAbort.abort(e);
    samples.push({
      kind,
      startedAtSeconds:
        loadStartedAt === undefined ? null : (start - loadStartedAt) / 1000,
      ms: performance.now() - start,
      ok: false,
      error: safeText(e.message),
    });
    throw e;
  }
}
async function stop() {
  await stopChild(child);
}
async function start() {
  child = spawn(
    process.execPath,
    [
      "--expose-gc",
      "--import",
      new URL("./memory-probe-preload.mjs", import.meta.url).href,
      "dist/index.js",
    ],
    {
      windowsHide: true,
      env: {
        ...process.env,
        KEYSTONE_SYNTHETIC_MEMORY_PROBE: "1",
        SHARED_HOSTING: "true",
        LOCAL_MODE: "false",
        NODE_ENV: "production",
        TENANTS_CONFIG_FILE: path.join(folder, "registry.json"),
        DATABASE_URL: "invalid-unused-global",
        PORT: "3116",
        STRIPE_SECRET_KEY: "",
        STRIPE_WEBHOOK_SECRET: "",
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    }
  );
  child.stdout.on("data", captureLog);
  child.stderr.on("data", captureLog);
  for (let j = 0; j < 100; j++) {
    try {
      if (
        (
          await wire(origin + "/api/health", {
            headers: { host: tenants[0].hosts[0] },
          })
        ).status === 200
      )
        return;
    } catch {}
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 200));
  }
  throw Error("Server failed startup");
}
async function memory(phase = "load", forceGc = false) {
  const sampledAt = performance.now(),
    pid = child?.pid;
  if (!pid) return;
  const row = {
    phase,
    elapsedSeconds:
      loadStartedAt === undefined ? 0 : (sampledAt - loadStartedAt) / 1000,
  };
  try {
    const snapshot = await requestMemory(child, { forceGc });
    Object.assign(row, snapshot.memory, {
      pid: snapshot.pid,
      timestampUtc: snapshot.timestampUtc,
      forcedGc: snapshot.forcedGc,
    });
    if (snapshot.beforeGc) row.beforeGc = snapshot.beforeGc;
    if (process.platform === "win32") {
      try {
        const { stdout } = await execFileAsync(
          "powershell.exe",
          ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).WorkingSet64`],
          { windowsHide: true, encoding: "utf8", timeout: 10000 }
        );
        const bytes = Number(stdout.trim());
        if (!Number.isFinite(bytes) || bytes <= 0)
          throw Error("Invalid working set");
        workingSetPeak = Math.max(workingSetPeak, bytes);
        row.workingSetBytes = bytes;
      } catch (e) {
        row.workingSetError = safeText(e.message);
      }
    }
  } catch (e) {
    row.error = safeText(e.message);
  }
  row.samplingDurationMs = performance.now() - sampledAt;
  if (forceGc) diagnosticSamples.push(row);
  else if (memorySamples.length < 100) memorySamples.push(row);
  else throw Error("Memory sample cap exceeded");
  if (row.error) throw Error(`Memory instrumentation failed: ${row.error}`);
}
function scheduleMemory() {
  console.log(
    `Load progress: ${Math.floor((performance.now() - loadStartedAt) / 1000)}s / ${durationSeconds}s, ${samples.length} measured requests, ${samples.filter(s => !s.ok).length} unexpected errors, ${completedReaders}/${readers} readers finished`
  );
  const pending = memory();
  memoryPending.add(pending);
  pending.then(
    () => memoryPending.delete(pending),
    error => {
      memoryPending.delete(pending);
      failure ??= error;
      loadAbort.abort(error);
      console.error("Memory probe failure", JSON.stringify(safeError(error)));
    }
  );
}

try {
  let occupied = false;
  try {
    await wire(origin);
    occupied = true;
  } catch {}
  assert.equal(occupied, false, "Port 3116 must be unused");
  result.builtServerSha256 = createHash("sha256")
    .update(await readFile("dist/index.js"))
    .digest("hex");
  result.startedAtUtc = new Date().toISOString();
  result.mysql = (
    await root.query("SELECT VERSION() AS version")
  )[0][0].version;
  for (let i = 0; i < companies; i++) {
    const name = `ksload${Date.now().toString(36)}${i}`,
      password = randomBytes(24).toString("hex");
    testSecrets.push(password);
    names.push(name);
    await root.query(`CREATE DATABASE \`${name}\``);
    await root.query(`CREATE USER '${name}'@'%' IDENTIFIED BY ?`, [password]);
    await root.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO '${name}'@'%'`);
    const databaseUrl = `mysql://${name}:${password}@127.0.0.1:33079/${name}`,
      c = await mysql.createConnection(databaseUrl);
    try {
      await migrate(drizzle(c), { migrationsFolder: "./drizzle" });
      await c.query(
        "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'synthetic-admin',?,'admin','full')",
        [`company-${i}`]
      );
      await c.query("INSERT INTO projects(id,name,managerId,state) VALUES ?", [
        Array.from({ length: 100 }, (_, n) => [
          n + 1,
          `company-${i} private job ${n + 1}`,
          1,
          "active",
        ]),
      ]);
      await c.query(
        "INSERT INTO tasks(id,projectId,name,kind,plannedPieces,plannedTons) VALUES ?",
        [
          Array.from({ length: 10 }, (_, n) => [
            n + 1,
            1,
            `Sequence ${n + 1}`,
            "sequence",
            10000,
            10000,
          ]),
        ]
      );
      await c.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,createdBy) VALUES ?",
        [
          Array.from({ length: 100 }, (_, n) => [
            n + 1,
            1,
            new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10),
            1,
          ]),
        ]
      );
      const event = JSON.stringify({
        action: {
          kind: "stage",
          stage: "delivered",
          done: true,
          date: "2026-11-09",
          note: `company-${i}`,
          documents: [],
        },
        at: "2026-11-09T00:00:00.000Z",
        by: 1,
        author: `company-${i}`,
        fingerprint: "synthetic",
      });
      for (let off = 0; off < count; off += 1000) {
        const h = [],
          p = [];
        for (let j = off; j < off + 1000; j++) {
          const reportId = Math.floor(j / 1000) + 1;
          h.push([1, `piece-${j % 10000}`, event]);
          p.push([
            1,
            reportId,
            (j % 10) + 1,
            `seed-${j}`,
            `piece-${j}`,
            `piece-${j}`,
            "synthetic",
            `company-${i} piece-${j}`,
            new Date(Date.UTC(2026, 0, reportId)).toISOString().slice(0, 10),
            2000,
            1,
            JSON.stringify({
              synthetic: true,
              company: i,
              name: `company-${i} piece-${j}`,
              weightSource: "synthetic catalog",
              unknownWeight: false,
            }),
            1,
          ]);
        }
        await c.query(
          "INSERT INTO model_workspace_events(projectId,pieceKey,event) VALUES ?",
          [h]
        );
        await c.query(
          "INSERT INTO production_events(projectId,reportId,taskId,requestId,pieceKey,activePieceKey,fingerprint,name,workDate,weightLb,tons,sourceSnapshot,createdBy) VALUES ?",
          [p]
        );
      }
      await c.query(
        "INSERT INTO daily_report_progress(reportId,projectId,taskId,reportDate,tons,pieces,productionEventId,posted) SELECT reportId,projectId,taskId,workDate,tons,pieces,id,0 FROM production_events"
      );
    } finally {
      await c.end();
    }
    const tenant = {
      id: `load${i}`,
      hosts: [`load${i}.example.test`],
      databaseUrl,
      storageRoot: path.join(folder, `load${i}`),
      env: {
        MANUS_PROJECT_ID: `fixture-load${i}`,
        MANUS_JWT_SECRET: randomBytes(32).toString("hex"),
      },
    };
    tenants.push(tenant);
    testSecrets.push(tenant.databaseUrl, tenant.env.MANUS_JWT_SECRET);
    tokens.push(
      await new SignJWT({
        openId: "synthetic-admin",
        appId: tenant.env.MANUS_PROJECT_ID,
        name: "Synthetic",
        tenantId: tenant.id,
      })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("keystone-shared")
        .setAudience(`keystone:${tenant.id}`)
        .setIssuedAt()
        .setExpirationTime("2h")
        .sign(new TextEncoder().encode(tenant.env.MANUS_JWT_SECRET))
    );
    testSecrets.push(tokens.at(-1));
    console.log(
      `Seeded company ${i + 1}/${companies}: ${count * 2} history events`
    );
  }
  await writeFile(path.join(folder, "registry.json"), JSON.stringify(tenants), {
    mode: 0o600,
  });
  await start();
  for (let i = 0; i < companies; i++) {
    const c = api(i);
    const jobs = await c.projects.list.query();
    assert.equal(jobs.length, 100);
    assert.ok(jobs.every(j => j.name.startsWith(`company-${i} `)));
    await c.model.workspaceHistory.query({
      projectId: 1,
      afterId: 0,
      limit: 100,
    });
    await c.model.workspaceHistory.query({
      projectId: 1,
      afterId: 90000,
      limit: 100,
    });
    await c.model.workspaceHistory.query({
      projectId: 1,
      afterId: 0,
      limit: 100,
      pieceKey: "piece-42",
    });
    await c.production.context.query({ projectId: 1 });
    await c.production.history.query({ projectId: 1, beforeId: 50000 });
  }
  result.dataset.projectsPerCompany = 100;
  result.dataset.eventBearingProjectsPerCompany = 1;
  result.dataset.dailyReportsPerCompany = 100;
  result.dataset.sequencesPerCompany = 10;
  result.dataset.linkedProgressRowsPerCompany = count;
  result.configuration.durationTargetSeconds = durationSeconds;
  result.configuration.tenantPool = {
    connectionLimit: 5,
    queueLimit: 100,
    maxIdle: 2,
    idleTimeoutMs: 60000,
    maximumConnectionsAcrossFiveTenants: 25,
  };
  await memory("warm-baseline-diagnostic", true);
  await memory("warm-baseline");
  const began = performance.now();
  loadStartedAt = began;
  memoryTimer = setInterval(scheduleMemory, 30000);
  const runs = Array.from({ length: readers }, (_, worker) =>
    (async () => {
      const i = worker % companies,
        c = api(i);
      for (let n = 0; n < iterations; n++) {
        await pace(began, n, iterations);
        const kind = [
          "historyRecent",
          "historyDeep",
          "historyPiece",
          "productionContext",
          "productionHistory",
          "projects",
        ][n % 6];
        await measured(kind, async () => {
          if (kind.startsWith("history")) {
            const page = await c.model.workspaceHistory.query({
              projectId: 1,
              afterId: kind === "historyDeep" ? 90000 : 0,
              limit: 100,
              ...(kind === "historyPiece" ? { pieceKey: "piece-42" } : {}),
            });
            assert.ok(page.events.length > 0 && page.events.length <= 100);
            assert.ok(
              page.events.every(e => e.event.author === `company-${i}`)
            );
          } else if (kind === "productionContext") {
            const page = await c.production.context.query({ projectId: 1 });
            assert.equal(page.eventTotal, count);
            assert.equal(page.events.length, 100);
            assert.ok(
              page.events.every(e => e.name.startsWith(`company-${i} `))
            );
          } else if (kind === "productionHistory") {
            const page = await c.production.history.query({
              projectId: 1,
              beforeId: 50000,
            });
            assert.equal(page.events.length, 100);
            assert.ok(
              page.events.every(e => e.name.startsWith(`company-${i} `))
            );
          } else {
            const jobs = await c.projects.list.query();
            assert.equal(jobs.length, 100);
            assert.ok(jobs.every(j => j.name.startsWith(`company-${i} `)));
          }
        });
        if (n % 30 === 0)
          await measured("crossCompanyDenied", async () => {
            await assert.rejects(
              api((i + 1) % companies, tokens[i]).projects.list.query(),
              e => e.data?.code === "UNAUTHORIZED"
            );
          });
      }
    })().finally(() => completedReaders++)
  );
  for (let i = 0; i < companies; i++)
    runs.push(
      (async () => {
        const c = api(i);
        for (let n = 0; n < writes; n++) {
          await pace(began, n, writes);
          const input = {
            projectId: 1,
            reportId: 1,
            eventId: n + 1,
            expectedRevision: n + 1,
            reason: "Synthetic load correction",
          };
          const replies = await Promise.all([
            measured("voidWrite", () => c.production.void.mutate(input)),
            measured("concurrentReplay", () => c.production.void.mutate(input)),
          ]);
          assert.ok(replies.every(r => r.revision === n + 2));
        }
      })()
    );
  const settled = await Promise.allSettled(
    runs.map(run =>
      run.catch(error => {
        failure ??= error;
        loadAbort.abort(error);
        throw error;
      })
    )
  );
  if (!failure) await pace(began, 1, 1);
  result.durationSeconds = (performance.now() - began) / 1000;
  clearInterval(memoryTimer);
  await Promise.allSettled([...memoryPending]);
  await memory();
  for (const r of settled) if (r.status === "rejected") throw r.reason;
  await memory("post-load-diagnostic", true);
  const idleBegan = performance.now();
  await memory("idle-start");
  for (let elapsed = 0; elapsed < idleSeconds; ) {
    const wait = Math.min(30, idleSeconds - elapsed);
    await new Promise(r => setTimeout(r, wait * 1000));
    elapsed += wait;
    await memory("idle");
  }
  result.idleObservationSeconds = (performance.now() - idleBegan) / 1000;
  await memory("post-idle-diagnostic", true);
  checks.push(
    `Company-specific data assertions on every read; ${readers * Math.ceil(iterations / 30)} cross-company token denials under load`,
    `${companies * writes} distinct voids and ${companies * writes} concurrent idempotent retries: exactly one revision increment per pair`
  );
  await stop();
  await start();
  for (let i = 0; i < companies; i++) {
    await measured("replayAfterRestart", async () => {
      const reply = await api(i).production.void.mutate({
        projectId: 1,
        reportId: 1,
        eventId: 1,
        expectedRevision: 1,
        reason: "Synthetic load correction",
      });
      assert.equal(reply.revision, writes + 1);
    });
    const c = await mysql.createConnection(tenants[i].databaseUrl);
    try {
      const [rows] = await c.query(
        "SELECT COUNT(*) AS n FROM production_events WHERE status='void'"
      );
      assert.equal(rows[0].n, writes);
      const [report] = await c.query(
        "SELECT revision FROM daily_reports WHERE id=1"
      );
      assert.equal(report[0].revision, writes + 1);
      const [progress] = await c.query(
        "SELECT COUNT(*) AS n,SUM(tons) AS tons,SUM(pieces) AS pieces FROM daily_report_progress"
      );
      assert.equal(progress[0].n, count - writes);
      assert.equal(Number(progress[0].tons), count - writes);
      assert.equal(Number(progress[0].pieces), count - writes);
    } finally {
      await c.end();
    }
  }
  checks.push(
    "Built-server process restart preserves committed writes and idempotent replay; SQL counts/revisions checked per company"
  );
} catch (e) {
  failure = e;
  result.failure = safeError(e);
  console.error(JSON.stringify(result.failure));
} finally {
  clearInterval(memoryTimer);
  await Promise.allSettled([...memoryPending]);
  await stop();
  if (failure && !result.failure) result.failure = safeError(failure);
  result.serverWorkingSetMaxSampledBytes = workingSetPeak;
  result.serverLogTruncated = serverLogTruncated;
  result.memorySamples = memorySamples;
  result.diagnosticMemorySamples = diagnosticSamples;
  const active = memorySamples.filter(s => s.phase === "load"),
    late = active.filter(s => s.elapsedSeconds >= durationSeconds / 2),
    idle = memorySamples.filter(s => s.phase.startsWith("idle"));
  result.memoryTrend = {
    load: Object.fromEntries(
      [...memoryFields, "workingSetBytes"].map(field => [
        field,
        trend(active, field),
      ])
    ),
    lateHalf: Object.fromEntries(
      [...memoryFields, "workingSetBytes"].map(field => [
        field,
        trend(late, field),
      ])
    ),
    idle: Object.fromEntries(
      [...memoryFields, "workingSetBytes"].map(field => [
        field,
        trend(idle, field),
      ])
    ),
    failedSamples: memorySamples.filter(s => s.error).length,
    note: "IPC process.memoryUsage from built-server PID; Windows working set sampled separately. GC diagnostics are outside measured traffic and excluded from trends. Positive slope, plateau or post-GC reduction alone cannot establish presence or absence of a leak. MySQL and load-driver memory excluded.",
  };
  const baseline = diagnosticSamples.find(
      s => s.phase === "warm-baseline-diagnostic"
    ),
    postLoad = diagnosticSamples.find(s => s.phase === "post-load-diagnostic"),
    postIdle = diagnosticSamples.find(s => s.phase === "post-idle-diagnostic");
  result.retainedHeapDiagnostic = {
    baselineHeapUsed: baseline?.heapUsed,
    postLoadHeapUsed: postLoad?.heapUsed,
    postIdleHeapUsed: postIdle?.heapUsed,
    postLoadMinusBaselineBytes:
      baseline && postLoad ? postLoad.heapUsed - baseline.heapUsed : null,
    postIdleMinusBaselineBytes:
      baseline && postIdle ? postIdle.heapUsed - baseline.heapUsed : null,
    note: "Two explicit full-GC requests per diagnostic only, outside measured load. Baseline warms all measured read routes but not mutations; additional route caches/JIT/module initialization can contribute to retained growth. Idle interval follows forced GC and is not a natural-GC control.",
  };
  result.machine.freeMemoryAfter = os.freemem();
  const quant = (a, q) =>
    a[Math.min(a.length - 1, Math.ceil(a.length * q) - 1)] ?? null;
  result.metrics = Object.fromEntries(
    [...new Set(samples.map(s => s.kind))].map(kind => {
      const rows = samples.filter(s => s.kind === kind),
        a = rows.map(s => s.ms).sort((a, b) => a - b);
      return [
        kind,
        {
          requests: rows.length,
          errors: rows.filter(s => !s.ok).length,
          p50Ms: quant(a, 0.5),
          p95Ms: quant(a, 0.95),
          p99Ms: quant(a, 0.99),
          maxMs: a.at(-1),
        },
      ];
    })
  );
  const loadSamples = samples.filter(
    s => s.kind !== "replayAfterRestart" && s.startedAtSeconds !== null
  );
  result.intervals = Array.from(
    { length: Math.ceil((result.durationSeconds || 0) / 30) },
    (_, i) => {
      const rows = loadSamples.filter(
          s => s.startedAtSeconds >= i * 30 && s.startedAtSeconds < (i + 1) * 30
        ),
        latencies = rows.map(s => s.ms).sort((a, b) => a - b);
      return {
        startSeconds: i * 30,
        endSeconds: Math.min((i + 1) * 30, result.durationSeconds),
        requests: rows.length,
        unexpectedErrors: rows.filter(s => !s.ok).length,
        p50Ms: quant(latencies, 0.5),
        p95Ms: quant(latencies, 0.95),
        p99Ms: quant(latencies, 0.99),
        maxMs: latencies.at(-1) ?? null,
      };
    }
  );
  result.totalMeasuredRequests = samples.length;
  result.unexpectedErrors = samples.filter(s => !s.ok).length;
  result.throughputRequestsPerSecond = result.durationSeconds
    ? samples.filter(s => s.kind !== "replayAfterRestart").length /
      result.durationSeconds
    : null;
  result.targetsMet =
    !failure &&
    Object.values(result.metrics).every(
      m => m.errors === 0 && m.p95Ms <= 1000 && m.p99Ms <= 2000
    );
  await writeFile(
    path.join(evidence, "customer-load-results.json"),
    JSON.stringify(result, null, 2)
  );
  await writeFile(
    path.join(evidence, "customer-load-samples.json"),
    JSON.stringify(samples)
  );
  await writeFile(
    path.join(evidence, "customer-load-server.log"),
    safeText(serverLog)
  );
  for (const name of names) {
    await root.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await root.query(`DROP USER IF EXISTS '${name}'@'%'`);
  }
  await root.end();
  await rm(folder, { recursive: true, force: true });
  console.log(JSON.stringify(result, null, 2));
}
if (failure) process.exitCode = 1;
