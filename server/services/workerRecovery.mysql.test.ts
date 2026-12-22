import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, closeTenantDatabases } from "../db";
import {
  withDatabaseTransaction,
  afterDatabaseCommit,
} from "../transactionContext";
import { runWithTenant, type Tenant } from "../tenancy";
import {
  drainDailyPostingRecomputes,
  retryFailedProjection,
} from "./dailyPostingRecovery";
import { sweepSla, transitionItem } from "./wf";
import { logItemStamp } from "./decisionStamp";
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
(enabled ? describe : describe.skip)(
  "atomic worker effects and connection-loss recovery",
  () => {
    let admin: Pool;
    const pools: Pool[] = [],
      tenants: Tenant[] = [],
      names: string[] = [];
    const scoped = <T>(i: number, fn: () => T) => runWithTenant(tenants[i], fn);
    const rows = async (query: string) =>
      (await pools[0].query(query))[0] as any[];
    beforeAll(async () => {
      vi.stubEnv("SHARED_HOSTING", "true");
      admin = mysql.createPool(process.env.POSTING_TEST_MYSQL!);
      for (let i = 0; i < 2; i++) {
        const name = "ksworker" + randomBytes(8).toString("hex");
        names.push(name);
        await admin.query("CREATE DATABASE ??", [name]);
        const uri = process.env.POSTING_TEST_MYSQL + "/" + name;
        pools.push(mysql.createPool(uri));
        tenants.push({
          id: name,
          hosts: [],
          databaseUrl: uri,
          storageRoot: "unused",
          env: {},
        });
        for (const file of readdirSync("drizzle")
          .filter(f => /^\d+.*\.sql$/.test(f))
          .sort())
          for (const statement of readFileSync("drizzle/" + file, "utf8")
            .split("--> statement-breakpoint")
            .filter(s => s.trim()))
            await pools[i].query(statement);
      }
    }, 60000);
    afterAll(async () => {
      await closeTenantDatabases();
      for (const pool of pools) await pool.end();
      if (admin) {
        for (const name of names) await admin.query("DROP DATABASE ??", [name]);
        await admin.end();
      }
      vi.unstubAllEnvs();
    });
    beforeEach(async () => {
      for (const trigger of ["fail_snapshot", "fail_notification"])
        await pools[0].query("DROP TRIGGER IF EXISTS " + trigger);
      for (const table of [
        "wf_events",
        "wf_items",
        "wf_sla_policies",
        "wf_states",
        "wf_apps",
        "notifications",
        "activities",
        "followers",
        "daily_report_postings",
        "daily_reports",
        "project_snapshots",
        "tasks",
        "projects",
        "settings",
        "users",
      ])
        await pools[0].query("DELETE FROM " + table);
      await pools[0].query(
        "INSERT INTO settings (`key`,value) VALUES('org',JSON_OBJECT('timezone','America/Phoenix'))"
      );
      await pools[0].query(
        "INSERT INTO users(id,openId,name,role,accessType) VALUES(1,'worker-test','Worker test','admin','full')"
      );
      await pools[0].query(
        "INSERT INTO projects(id,name,state,totalTons) VALUES(1,'Synthetic','active',10)"
      );
      await pools[0].query(
        "INSERT INTO tasks(id,projectId,name,kind,plannedTons,erectedTons,plannedPieces,erectedPieces) VALUES(1,1,'Sequence','sequence',10,2,10,2)"
      );
      // A posting belongs to a daily report; the database refuses one without it.
      await pools[0].query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(1,1,'2026-11-10','approved')"
      );
    });
    it("rolls back all projection writes and keeps receipt pending when snapshot persistence fails; retry converges", async () => {
      await pools[0].query(
        "INSERT INTO daily_report_postings(reportId,action,actorId,snapshot) VALUES(1,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',1)))"
      );
      await pools[0].query(
        "CREATE TRIGGER fail_snapshot BEFORE INSERT ON project_snapshots FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected snapshot failure'"
      );
      await scoped(0, () => drainDailyPostingRecomputes());
      expect(
        (await rows("SELECT percentComplete FROM projects"))[0].percentComplete
      ).toBe(0);
      expect(
        (await rows("SELECT percentComplete FROM tasks"))[0].percentComplete
      ).toBe(0);
      expect(
        (await rows("SELECT recomputedAt FROM daily_report_postings"))[0]
          .recomputedAt
      ).toBeNull();
      await pools[0].query("DROP TRIGGER fail_snapshot");
      await pools[0].query(
        "UPDATE daily_report_postings SET recomputeNextAttemptAt=NULL"
      );
      await scoped(0, () => drainDailyPostingRecomputes());
      expect(
        (await rows("SELECT percentComplete FROM projects"))[0].percentComplete
      ).toBe(20);
      expect(
        (await rows("SELECT recomputedAt FROM daily_report_postings"))[0]
          .recomputedAt
      ).not.toBeNull();
      await scoped(0, () => drainDailyPostingRecomputes());
      expect(await rows("SELECT id FROM project_snapshots")).toHaveLength(1);
    });
    it("quarantines a poison projection after five failures without starving another job, with audited operator retry", async () => {
      await pools[0].query(
        "INSERT INTO projects(id,name,state) VALUES(2,'Other job','active')"
      );
      await pools[0].query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(2,2,'2026-11-10','approved')"
      );
      await pools[0].query(
        "INSERT INTO daily_report_postings(id,reportId,action,actorId,snapshot) VALUES(1,1,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',1))),(2,2,'approve',1,JSON_OBJECT('report',JSON_OBJECT('projectId',2)))"
      );
      await pools[0].query(
        "CREATE TRIGGER fail_snapshot BEFORE INSERT ON project_snapshots FOR EACH ROW BEGIN IF NEW.projectId=1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected'; END IF; END"
      );
      for (let i = 0; i < 5; i++) {
        await pools[0].query(
          "UPDATE daily_report_postings SET recomputeNextAttemptAt=NULL WHERE id=1"
        );
        await scoped(0, () => drainDailyPostingRecomputes());
      }
      const receipts = await rows(
        "SELECT * FROM daily_report_postings ORDER BY id"
      );
      expect(receipts[0].recomputeAttempts).toBe(5);
      expect(receipts[0].recomputeFailedAt).not.toBeNull();
      expect(receipts[1].recomputedAt).not.toBeNull();
      await pools[0].query("DROP TRIGGER fail_snapshot");
      await scoped(0, () =>
        retryFailedProjection(1, "Synthetic operator", "Fixture repaired")
      );
      await scoped(0, () => drainDailyPostingRecomputes());
      expect(
        (
          await rows(
            "SELECT recomputedAt FROM daily_report_postings WHERE id=1"
          )
        )[0].recomputedAt
      ).not.toBeNull();
      expect(
        await rows("SELECT id FROM activities WHERE action='retry_projection'")
      ).toHaveLength(1);
    });
    it("lost transaction connection rolls back effects and discards dispatch; a fresh worker succeeds", async () => {
      let connectionId = 0,
        release!: () => void,
        ready!: () => void;
      const reached = new Promise<void>(r => (ready = r)),
        resume = new Promise<void>(r => (release = r));
      const sent = vi.fn(async () => {});
      const work = scoped(0, () =>
        withDatabaseTransaction(async () => {
          const d = await db();
          const result = await d.execute(sql`SELECT CONNECTION_ID() id`);
          connectionId = (result[0] as any)[0].id;
          await d.execute(
            sql`UPDATE projects SET name='uncommitted' WHERE id=1`
          );
          await afterDatabaseCommit(sent);
          ready();
          await resume;
          await (
            await db()
          ).execute(sql`UPDATE projects SET name='stale' WHERE id=1`);
        })
      );
      const outcome = work.then(
        () => null,
        e => e
      );
      await reached;
      await admin.query("KILL CONNECTION " + Number(connectionId));
      release();
      expect(await outcome).toBeInstanceOf(Error);
      expect(sent).not.toHaveBeenCalled();
      expect((await rows("SELECT name FROM projects"))[0].name).toBe(
        "Synthetic"
      );
      await scoped(0, () =>
        withDatabaseTransaction(async () => {
          await (
            await db()
          ).execute(sql`UPDATE projects SET name='recovered' WHERE id=1`);
          await afterDatabaseCommit(sent);
        })
      );
      expect(sent).toHaveBeenCalledOnce();
      expect((await rows("SELECT name FROM projects"))[0].name).toBe(
        "recovered"
      );
    });
    it("rejects switching company inside a transaction and executes post-commit work outside its closed context", async () => {
      await expect(
        scoped(0, () => withDatabaseTransaction(() => scoped(1, () => db())))
      ).rejects.toThrow("company");
      await scoped(0, () =>
        withDatabaseTransaction(async () => {
          await afterDatabaseCommit(async () => {
            await (
              await db()
            ).execute(sql`UPDATE projects SET name='after commit' WHERE id=1`);
          });
        })
      );
      expect((await rows("SELECT name FROM projects"))[0].name).toBe(
        "after commit"
      );
    });
    async function slaFixture() {
      await pools[0].query(
        "INSERT INTO wf_apps(id,`key`,name,pluralName,numberPrefix) VALUES(1,'test','Test','Tests','T')"
      );
      await pools[0].query(
        "INSERT INTO wf_states(id,appId,name,category) VALUES(1,1,'Open','start'),(2,1,'Closed','end')"
      );
      await pools[0].query(
        "INSERT INTO wf_sla_policies(appId,stateId,action,toStateId) VALUES(1,1,'transition',2)"
      );
      // Entered its state on 2019-12-31 under a 24-hour policy, so its stored deadline is what the
      // clock rules give: the sweep's one-time recalculation keeps it, and the item is overdue.
      await pools[0].query(
        "INSERT INTO wf_items(id,appId,projectId,number,title,stateId,assigneeId,slaDueAt,stateEnteredAt,createdAt) VALUES(1,1,1,1,'Synthetic SLA',1,1,'2020-01-01','2019-12-31','2019-12-31')"
      );
    }
    it("overlapping SLA sweepers commit one transition, audit and notification", async () => {
      await slaFixture();
      await Promise.all([
        scoped(0, () => sweepSla()),
        scoped(0, () => sweepSla()),
      ]);
      expect((await rows("SELECT stateId FROM wf_items"))[0].stateId).toBe(2);
      expect(await rows("SELECT id FROM wf_events")).toHaveLength(1);
      expect(await rows("SELECT id FROM activities")).toHaveLength(1);
      expect(await rows("SELECT id FROM notifications")).toHaveLength(1);
    });
    it("SLA notification failure rolls back transition and audit so the next sweep recovers", async () => {
      await slaFixture();
      await pools[0].query(
        "CREATE TRIGGER fail_notification BEFORE INSERT ON notifications FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected notification failure'"
      );
      await scoped(0, () => sweepSla());
      expect((await rows("SELECT stateId FROM wf_items"))[0].stateId).toBe(1);
      expect(await rows("SELECT id FROM wf_events")).toHaveLength(0);
      await pools[0].query("DROP TRIGGER fail_notification");
      await scoped(0, () => sweepSla());
      expect(await rows("SELECT id FROM wf_events")).toHaveLength(1);
    });
    it("refuses a state change on a log item someone changed since it was opened", async () => {
      await slaFixture();
      await pools[0].query(
        "INSERT INTO wf_transitions(id,appId,fromStateId,toStateId,name,userAllowed) VALUES(1,1,1,2,'Close',1)"
      );
      const opened = logItemStamp(
        (await rows("SELECT * FROM wf_items WHERE id=1"))[0],
        {},
        []
      );
      // Someone else edits the item while it is open on another screen.
      await pools[0].query(
        "UPDATE wf_items SET title='Revised scope' WHERE id=1"
      );
      const person = { user: { id: 1, name: "PM", isActive: true } } as any;
      await expect(
        scoped(0, () =>
          transitionItem(person, 1, { transitionId: 1, seenStamp: opened })
        )
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await rows("SELECT stateId FROM wf_items"))[0].stateId).toBe(1);
      const fresh = logItemStamp(
        (await rows("SELECT * FROM wf_items WHERE id=1"))[0],
        {},
        []
      );
      await scoped(0, () =>
        transitionItem(person, 1, { transitionId: 1, seenStamp: fresh })
      );
      expect((await rows("SELECT stateId FROM wf_items"))[0].stateId).toBe(2);
    });
  }
);
