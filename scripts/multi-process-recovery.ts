import assert from "node:assert/strict";
import { fork, type ChildProcess, type ForkOptions } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

// Hard allowlist: DATABASE_URL is never used. Own random schemas only.
assert.equal(
  process.env.POSTING_TEST_MYSQL,
  "mysql://root@127.0.0.1:33079",
  "Set POSTING_TEST_MYSQL to the dedicated disposable local server"
);
const admin = mysql.createPool(process.env.POSTING_TEST_MYSQL);
const names = ["a", "b"].map(
  s => "ksmultiprocess" + randomBytes(10).toString("hex") + s
);
const owned: string[] = [],
  pools: mysql.Pool[] = [],
  children = new Set<ChildProcess>();
type Message = { event: string; data: any; pid: number };
function worker(i: number, mode: string) {
  const child = fork(
    fileURLToPath(
      new URL("./multi-process-recovery-child.ts", import.meta.url)
    ),
    [names[i], mode],
    {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      windowsHide: true,
      env: {
        ...process.env,
        SHARED_HOSTING: "true",
        DATABASE_URL: "",
        BILLING_ENABLED: "false",
      },
    } as ForkOptions
  );
  children.add(child);
  const queue: Message[] = [];
  let wake: (() => void) | undefined;
  let exited = false;
  const exit = new Promise<void>(resolve =>
    child.once("exit", () => {
      exited = true;
      children.delete(child);
      wake?.();
      resolve();
    })
  );
  child.on("message", (m: Message) => {
    queue.push(m);
    wake?.();
  });
  child.on("error", () => {
    queue.push({ event: "failure", data: { mode }, pid: child.pid! });
    wake?.();
  });
  async function wait(event: string): Promise<Message> {
    const deadline = Date.now() + 30000;
    while (true) {
      const failure = queue.find(m => m.event === "failure");
      assert.ok(!failure, `Worker ${mode} failed`);
      const index = queue.findIndex(m => m.event === event);
      if (index >= 0) return queue.splice(index, 1)[0];
      assert.ok(!exited, `Worker ${mode} exited before ${event}`);
      assert.ok(
        Date.now() < deadline,
        `Worker ${mode} timed out waiting for ${event}`
      );
      await new Promise<void>(resolve => {
        const timer = setTimeout(
          () => {
            wake = undefined;
            resolve();
          },
          Math.max(1, deadline - Date.now())
        );
        wake = () => {
          clearTimeout(timer);
          wake = undefined;
          resolve();
        };
      });
    }
  }
  async function stop() {
    if (!exited) child.kill("SIGKILL");
    await exit;
  }
  return {
    wait,
    stop,
    resume: () => child.send({ resume: true }),
    pid: child.pid,
  };
}
async function rows(i: number, q: string) {
  return (await pools[i].query(q))[0] as any[];
}
async function count(i: number, table: string, n: number) {
  assert.equal(
    (await rows(i, "SELECT COUNT(*) n FROM " + table))[0].n,
    n,
    `${table} company ${i}`
  );
}
async function resetReports() {
  for (const p of pools) {
    for (const t of [
      "report_schedule_receipts",
      "report_schedule_runs",
      "report_snapshots",
      "notifications",
      "report_schedules",
    ])
      await p.query("DELETE FROM " + t);
    await p.query(
      "INSERT INTO report_schedules(id,reportId,ownerId,frequency,dayOfWeek,hour,recipientIds,nextRunAt) VALUES(1,1,1,'weekly',1,6,'[1,2]',TIMESTAMPADD(MINUTE,-1,CURRENT_TIMESTAMP))"
    );
  }
}
async function expireReport() {
  await pools[0].query(
    "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
  );
}
async function run(i: number, mode: string) {
  const w = worker(i, mode);
  const result = await w.wait("done");
  await w.stop();
  return result.data;
}
async function reportState(i: number, n: number) {
  for (const table of [
    "report_snapshots",
    "notifications",
    "report_schedule_receipts",
  ])
    await count(i, table, n);
}
const checks: string[] = [];
function passed(name: string) {
  checks.push(name);
  console.log(JSON.stringify({ check: name, status: "passed" }));
}
async function main() {
  for (const name of names) {
    await admin.query("CREATE DATABASE ??", [name]);
    owned.push(name);
    const p = mysql.createPool(process.env.POSTING_TEST_MYSQL + "/" + name);
    pools.push(p);
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort())
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await p.query(statement);
    await p.query(
      "CREATE TABLE fixture_receiver(deliveryId VARCHAR(64) PRIMARY KEY, arrivals INT NOT NULL)"
    );
  }
  for (const phase of ["claim", "midcommit", "aftercommit"]) {
    await resetReports();
    const w = worker(0, "report-" + phase);
    await w.wait(
      phase === "claim"
        ? "claimed"
        : phase === "midcommit"
          ? "uncommitted"
          : "committed"
    );
    if (phase !== "midcommit")
      assert.equal((await run(0, "report-contend")).claimed, false);
    await w.stop();
    await reportState(0, phase === "aftercommit" ? 1 : 0);
    await reportState(1, 0);
    await expireReport();
    await run(0, "report-recover");
    await reportState(0, 2);
    await reportState(1, 0);
    assert.equal(
      (await rows(0, "SELECT status FROM report_schedule_runs"))[0].status,
      "complete"
    );
    passed("report process killed " + phase + "; replacement converged");
  }
  await resetReports();
  const stale = worker(0, "report-stale");
  await stale.wait("claimed");
  await expireReport();
  const replacement = worker(0, "report-aftercommit");
  await replacement.wait("committed");
  stale.resume();
  assert.deepEqual((await stale.wait("done")).data, {
    committed: false,
    finished: false,
  });
  await stale.stop();
  await run(1, "report-recover");
  replacement.resume();
  await replacement.wait("done");
  await replacement.stop();
  for (let i = 0; i < 2; i++) {
    await reportState(i, 2);
    assert.ok(
      (await rows(i, "SELECT reportName FROM report_snapshots")).every(
        r => r.reportName === names[i]
      )
    );
  }
  passed(
    "live stale report owner fenced after replacement; identical company IDs isolated"
  );
  for (let i = 0; i < 2; i++) {
    await pools[i].query(
      "INSERT INTO settings (`key`,value) VALUES('org',JSON_OBJECT('timezone','America/Phoenix'))"
    );
    await pools[i].query(
      "INSERT INTO projects(id,name,state,totalTons) VALUES(1,'Synthetic','active',10)"
    );
    await pools[i].query(
      "INSERT INTO tasks(id,projectId,name,kind,plannedTons,erectedTons,plannedPieces,erectedPieces) VALUES(1,1,'Sequence','sequence',10,2,10,2)"
    );
    // A posting belongs to a report (foreign key), so the report row comes first.
    await pools[i].query(
      "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(1,1,'2026-01-05','approved')"
    );
    await pools[i].query(
      "INSERT INTO daily_report_postings(id,reportId,action,actorId,snapshot) VALUES(1,1,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',1)))"
    );
  }
  const projection = worker(0, "projection-midcommit");
  await projection.wait("uncommitted");
  // Consistent reads verify the projection is still unpublished while the worker is alive.
  assert.equal(
    (await rows(0, "SELECT percentComplete FROM projects"))[0].percentComplete,
    0
  );
  await projection.stop();
  assert.equal(
    (await rows(0, "SELECT recomputedAt FROM daily_report_postings"))[0]
      .recomputedAt,
    null
  );
  await count(0, "project_snapshots", 0);
  await run(0, "projection-recover");
  await run(0, "projection-recover");
  assert.equal(
    (await rows(0, "SELECT percentComplete FROM projects"))[0].percentComplete,
    20
  );
  assert.notEqual(
    (await rows(0, "SELECT recomputedAt FROM daily_report_postings"))[0]
      .recomputedAt,
    null
  );
  await count(0, "project_snapshots", 1);
  assert.equal(
    (await rows(1, "SELECT percentComplete FROM projects"))[0].percentComplete,
    0
  );
  await count(1, "project_snapshots", 0);
  passed(
    "process killed after real projection writes rolled back; new process recovered once"
  );
  async function resetWebhook() {
    for (const p of pools) {
      await p.query("DELETE FROM webhook_deliveries");
      await p.query("DELETE FROM fixture_receiver");
      // A delivery belongs to a webhook (foreign key). A disabled one that never sends is enough here.
      await p.query(
        "INSERT IGNORE INTO webhooks(id,name,url,secret,events,isActive) VALUES(1,'Synthetic disabled hook','https://example.invalid/never-send','synthetic-only',JSON_ARRAY('fixture'),false)"
      );
      await p.query(
        "INSERT INTO webhook_deliveries(id,webhookId,deliveryId,event,payload,status,attempts,nextAttemptAt) VALUES(1,1,'stable-synthetic-id','test',JSON_OBJECT(),'pending',0,CURRENT_TIMESTAMP)"
      );
    }
  }
  async function expireWebhook() {
    await pools[0].query(
      "UPDATE webhook_deliveries SET leaseExpiresAt=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP),nextAttemptAt=CURRENT_TIMESTAMP"
    );
  }
  for (const phase of ["claim", "accepted"]) {
    await resetWebhook();
    const w = worker(0, "webhook-" + phase);
    await w.wait(phase === "claim" ? "claimed" : "accepted");
    assert.equal((await run(0, "webhook-contend")).claimed, false);
    await w.stop();
    await expireWebhook();
    assert.equal(
      (await run(0, "webhook-recover")).deliveryId,
      "stable-synthetic-id"
    );
    const [r] = await rows(0, "SELECT * FROM fixture_receiver");
    assert.equal(r.arrivals, phase === "claim" ? 1 : 2);
    await count(0, "fixture_receiver", 1);
    await count(1, "fixture_receiver", 0);
    const [delivery] = await rows(
      0,
      "SELECT status,attempts FROM webhook_deliveries"
    );
    assert.deepEqual(delivery, { status: "success", attempts: 2 });
    passed(
      "webhook process killed " +
        phase +
        "; stable ID local receiver deduplicated"
    );
  }
  await resetWebhook();
  const old = worker(0, "webhook-stale");
  await old.wait("claimed");
  await expireWebhook();
  const fresh = worker(0, "webhook-accepted");
  await fresh.wait("accepted");
  old.resume();
  assert.equal((await old.wait("done")).data.finished, false);
  await old.stop();
  await run(1, "webhook-recover");
  fresh.resume();
  await fresh.wait("done");
  await fresh.stop();
  for (let i = 0; i < 2; i++) {
    await count(i, "fixture_receiver", 1);
    assert.equal(
      (await rows(i, "SELECT arrivals FROM fixture_receiver"))[0].arrivals,
      1
    );
  }
  passed(
    "live stale webhook ACK fenced; identical company delivery IDs isolated"
  );
  console.log(
    JSON.stringify({
      status: "passed",
      checks: checks.length,
      externalHttpCalls: 0,
      billingEnabled: false,
    })
  );
}
try {
  await main();
} finally {
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(
    [...children].map(
      child =>
        new Promise<void>(resolve => {
          if (child.exitCode !== null || child.signalCode !== null) resolve();
          else child.once("exit", () => resolve());
        })
    )
  );
  for (const p of pools) await p.end();
  for (const name of owned) await admin.query("DROP DATABASE ??", [name]);
  await admin.end();
}
