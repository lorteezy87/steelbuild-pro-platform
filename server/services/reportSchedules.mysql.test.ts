import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import {
  reportSchedules,
  reportSnapshots,
  notifications,
} from "../../drizzle/schema";
import {
  claimReportOccurrence,
  commitReportRecipient,
  finishReportOccurrence,
} from "./reportSchedules";
const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("report worker recovery on real MySQL", () => {
  let admin: Pool,
    pool: Pool,
    other: Pool,
    d: ReturnType<typeof drizzle>,
    d2: ReturnType<typeof drizzle>;
  const names = [
    `keystone_reports_${Date.now()}`,
    `keystone_reports_other_${Date.now()}`,
  ];
  const rows = async (sql: string) => (await pool.query(sql))[0] as any[];
  const schedule = async () =>
    (
      await d.select().from(reportSchedules).where(eq(reportSchedules.id, 1))
    )[0];
  beforeAll(async () => {
    admin = mysql.createPool(url!);
    for (const name of names) {
      await admin.query(`CREATE DATABASE ${name}`);
      const uri = new URL(url!);
      uri.pathname = "/" + name;
      const p = mysql.createPool({ uri: uri.toString(), connectionLimit: 8 });
      for (const file of readdirSync("drizzle")
        .filter(f => /^\d+.*\.sql$/.test(f))
        .sort())
        for (const sql of readFileSync("drizzle/" + file, "utf8")
          .split("--> statement-breakpoint")
          .filter(s => s.trim()))
          await p.query(sql);
      if (name === names[0]) {
        pool = p;
        d = drizzle(p);
      } else {
        other = p;
        d2 = drizzle(p);
      }
    }
  }, 60000);
  afterAll(async () => {
    await pool?.end();
    await other?.end();
    if (admin) {
      for (const name of names) await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    for (const p of [pool, other]) {
      for (const t of [
        "report_schedule_receipts",
        "report_schedule_runs",
        "report_snapshots",
        "notifications",
        "report_schedules",
      ])
        await p.query(`DELETE FROM ${t}`);
      await p.query(
        `INSERT INTO report_schedules(id,reportId,ownerId,frequency,dayOfWeek,hour,recipientIds,nextRunAt) VALUES(1,1,1,'weekly',1,6,'[1,2]',TIMESTAMPADD(MINUTE,-1,CURRENT_TIMESTAMP))`
      );
    }
  });
  const publish =
    (userId: number, fail = false) =>
    async (tx: any) => {
      const [{ id: snapshotId }] = await tx
        .insert(reportSnapshots)
        .values({
          reportId: 1,
          scheduleId: 1,
          userId,
          reportName: "test",
          config: {},
          result: {},
          rowCount: 0,
        })
        .$returningId();
      const [{ id: notificationId }] = await tx
        .insert(notifications)
        .values({
          userId,
          title: "snapshot",
          link: `/reports/snapshots/${snapshotId}`,
        })
        .$returningId();
      if (fail) throw new Error("simulated crash before receipt");
      return { snapshotId, notificationId };
    };
  it("only one concurrent claimant wins; an unexpired claim cannot be stolen", async () => {
    const s = await schedule();
    const claims = await Promise.all([
      claimReportOccurrence(d, s),
      claimReportOccurrence(d, s),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await claimReportOccurrence(d, s)).toBeNull();
    expect((await schedule()).nextRunAt).toEqual(s.nextRunAt);
  });
  it("rolls back snapshot and notification on crash, then retries without losing the due date", async () => {
    const s = await schedule(),
      c = (await claimReportOccurrence(d, s))!;
    await expect(
      commitReportRecipient(d, s, c, 1, publish(1, true))
    ).rejects.toThrow("simulated crash");
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(0);
    expect(await rows("SELECT * FROM notifications")).toHaveLength(0);
    expect(await rows("SELECT * FROM report_schedule_receipts")).toHaveLength(
      0
    );
    expect(
      await finishReportOccurrence(d, s, c, "America/Phoenix", ["failure"])
    ).toBe(false);
    const retry = (await claimReportOccurrence(d, await schedule()))!;
    expect(retry.id).toBe(c.id);
    await commitReportRecipient(d, s, retry, 1, publish(1));
    await commitReportRecipient(d, s, retry, 2, publish(2));
    expect(await finishReportOccurrence(d, s, retry, "America/Phoenix")).toBe(
      true
    );
    expect((await schedule()).nextRunAt!.getTime()).toBeGreaterThan(
      s.nextRunAt!.getTime()
    );
  });
  it("resumes after committed delivery and lease expiry, fencing old worker and avoiding duplicate recipients", async () => {
    const s = await schedule(),
      old = (await claimReportOccurrence(d, s))!;
    await commitReportRecipient(d, s, old, 1, publish(1));
    await pool.query(
      "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
    );
    const fresh = (await claimReportOccurrence(d, s))!;
    expect(fresh.id).toBe(old.id);
    expect(fresh.token).not.toBe(old.token);
    expect(await commitReportRecipient(d, s, old, 2, publish(2))).toBe(false);
    expect(await finishReportOccurrence(d, s, old, "America/Phoenix")).toBe(
      false
    );
    await commitReportRecipient(d, s, fresh, 1, publish(1));
    await commitReportRecipient(d, s, fresh, 2, publish(2));
    expect(await finishReportOccurrence(d, s, fresh, "America/Phoenix")).toBe(
      true
    );
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(2);
    expect(await rows("SELECT * FROM notifications")).toHaveLength(2);
  });
  it("rolls back publication if the lease expires inside its transaction", async () => {
    const s = await schedule(),
      c = (await claimReportOccurrence(d, s))!;
    await expect(
      commitReportRecipient(d, s, c, 1, async tx => {
        const result = await publish(1)(tx);
        await tx.execute(
          sql`UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)`
        );
        return result;
      })
    ).rejects.toThrow("lease expired");
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(0);
    expect(await rows("SELECT * FROM notifications")).toHaveLength(0);
    expect(await rows("SELECT * FROM report_schedule_receipts")).toHaveLength(
      0
    );
  });
  it("bounds crashes at five attempts, pauses exhausted schedule, and permits explicit revision resume", async () => {
    const s = await schedule();
    let firstId = 0;
    for (let i = 0; i < 5; i++) {
      const claim = (await claimReportOccurrence(d, s))!;
      expect(claim).not.toBeNull();
      if (i === 0) firstId = claim.id;
      else expect(claim.id).toBe(firstId);
      await pool.query(
        "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
      );
    }
    expect(await claimReportOccurrence(d, s)).toBeNull();
    expect((await rows("SELECT * FROM report_schedule_runs"))[0]).toMatchObject(
      { attempts: 5, status: "failed" }
    );
    expect(await schedule()).toMatchObject({
      isActive: false,
      lastError: expect.stringContaining("5 attempts"),
    });
    await pool.query(
      "UPDATE report_schedules SET isActive=1,updatedAt=TIMESTAMPADD(SECOND,1,updatedAt)"
    );
    const resumed = await schedule(),
      claim = (await claimReportOccurrence(d, resumed))!;
    expect(claim.id).not.toBe(firstId);
    await commitReportRecipient(d, resumed, claim, 1, publish(1));
    await commitReportRecipient(d, resumed, claim, 2, publish(2));
    expect(
      await finishReportOccurrence(d, resumed, claim, "America/Phoenix")
    ).toBe(true);
    expect(
      await rows("SELECT * FROM report_schedule_runs WHERE status='failed'")
    ).toHaveLength(1);
  });
  it("finishes a fully delivered fifth attempt after crash without pausing or duplicating", async () => {
    const s = await schedule();
    for (let i = 0; i < 4; i++) {
      await claimReportOccurrence(d, s);
      await pool.query(
        "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
      );
    }
    const fifth = (await claimReportOccurrence(d, s))!;
    await commitReportRecipient(d, s, fifth, 1, publish(1));
    await commitReportRecipient(d, s, fifth, 2, publish(2));
    await pool.query(
      "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
    );
    const completion = (await claimReportOccurrence(d, s))!;
    expect(completion).toMatchObject({
      id: fifth.id,
      attempts: 5,
      completionOnly: true,
    });
    expect(completion.token).not.toBe(fifth.token);
    expect(
      await finishReportOccurrence(d, s, completion, "America/Phoenix")
    ).toBe(true);
    expect(await schedule()).toMatchObject({ isActive: true, lastError: null });
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(2);
    expect(await rows("SELECT * FROM notifications")).toHaveLength(2);
    expect((await rows("SELECT * FROM report_schedule_runs"))[0]).toMatchObject(
      { attempts: 5, status: "complete" }
    );
  });
  it("expiry alone rejects publication even before another worker claims", async () => {
    const s = await schedule(),
      c = (await claimReportOccurrence(d, s))!;
    await pool.query(
      "UPDATE report_schedule_runs SET leaseUntil=TIMESTAMPADD(SECOND,-1,CURRENT_TIMESTAMP)"
    );
    expect(await commitReportRecipient(d, s, c, 1, publish(1))).toBe(false);
  });
  it.each([
    "UPDATE report_schedules SET isActive=0",
    "UPDATE report_schedules SET hour=7,updatedAt=TIMESTAMPADD(SECOND,1,updatedAt)",
    "DELETE FROM report_schedules",
  ])("fences schedule mutation: %s", async mutation => {
    const s = await schedule(),
      c = (await claimReportOccurrence(d, s))!;
    await pool.query(mutation);
    expect(await commitReportRecipient(d, s, c, 1, publish(1))).toBe(false);
    expect(await finishReportOccurrence(d, s, c, "America/Phoenix")).toBe(
      false
    );
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(0);
  });
  it("serializes duplicate recipient commits and keeps identical IDs isolated in separate tenant databases", async () => {
    const s = await schedule(),
      c = (await claimReportOccurrence(d, s))!;
    await Promise.all([
      commitReportRecipient(d, s, c, 1, publish(1)),
      commitReportRecipient(d, s, c, 1, publish(1)),
    ]);
    expect(await rows("SELECT * FROM report_snapshots")).toHaveLength(1);
    const s2 = (await d2.select().from(reportSchedules))[0],
      c2 = (await claimReportOccurrence(d2, s2))!;
    await commitReportRecipient(d2, s2, c2, 1, publish(1));
    expect(
      (await other.query("SELECT * FROM report_schedule_receipts"))[0]
    ).toHaveLength(1);
    expect(await commitReportRecipient(d2, s2, c, 2, publish(2))).toBe(false);
    expect(await rows("SELECT * FROM report_schedule_receipts")).toHaveLength(
      1
    );
  });
});
