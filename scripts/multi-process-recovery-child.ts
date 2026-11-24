// Disposable local regression worker. Never starts the application or external transport.
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import {
  reportSchedules,
  reportSnapshots,
  notifications,
} from "../drizzle/schema";
import {
  claimReportOccurrence,
  commitReportRecipient,
  finishReportOccurrence,
} from "../server/services/reportSchedules";
import { claimDelivery, finishDelivery } from "../server/webhooks/lease";
import { db, closeTenantDatabases, type Db } from "../server/db";
import { runWithTenant } from "../server/tenancy";
import { withDatabaseTransaction } from "../server/transactionContext";
import { recomputeProject } from "../server/services/recompute";
import { drainDailyPostingRecomputes } from "../server/services/dailyPostingRecovery";

const [database, mode] = process.argv.slice(2);
assert.match(database, /^ksmultiprocess[a-f0-9]+[ab]$/);
assert.equal(process.env.POSTING_TEST_MYSQL, "mysql://root@127.0.0.1:33079");
const uri = process.env.POSTING_TEST_MYSQL + "/" + database;
// Same driver at run time; the promise-pool and callback-pool wrappers only differ in their declared types.
const pool = mysql.createPool(uri),
  d = drizzle(pool) as unknown as Db;
const send = (event: string, data: unknown = {}) =>
  process.send?.({ event, data, pid: process.pid });
async function barrier(event: string, data: unknown = {}) {
  const resume = new Promise<void>(resolve =>
    process.once("message", () => resolve())
  );
  send(event, data);
  await resume;
}
async function main() {
  if (mode.startsWith("report")) {
    const [s] = await d.select().from(reportSchedules);
    const claim = await claimReportOccurrence(d, s);
    if (mode === "report-contend") {
      send("done", { claimed: !!claim });
      return;
    }
    assert.ok(claim);
    const publish = (userId: number) => async (tx: any) => {
      const [{ id: snapshotId }] = await tx
        .insert(reportSnapshots)
        .values({
          reportId: 1,
          scheduleId: 1,
          userId,
          reportName: database,
          config: {},
          result: {},
          rowCount: 0,
        })
        .$returningId();
      const [{ id: notificationId }] = await tx
        .insert(notifications)
        .values({
          userId,
          title: database,
          link: `/reports/snapshots/${snapshotId}`,
        })
        .$returningId();
      if (mode === "report-midcommit") await barrier("uncommitted");
      return { snapshotId, notificationId };
    };
    if (mode === "report-claim") await barrier("claimed");
    if (mode === "report-stale") {
      await barrier("claimed");
      const committed = await commitReportRecipient(d, s, claim, 2, publish(2));
      const finished = await finishReportOccurrence(
        d,
        s,
        claim,
        "America/Phoenix"
      );
      send("done", { committed, finished });
      return;
    }
    assert.equal(await commitReportRecipient(d, s, claim, 1, publish(1)), true);
    if (mode === "report-aftercommit") await barrier("committed");
    assert.equal(await commitReportRecipient(d, s, claim, 2, publish(2)), true);
    assert.equal(
      await finishReportOccurrence(d, s, claim, "America/Phoenix"),
      true
    );
    send("done");
  } else if (mode.startsWith("webhook")) {
    const c = await claimDelivery(d, 1);
    if (mode === "webhook-contend") {
      send("done", { claimed: !!c });
      return;
    }
    assert.ok(c);
    if (mode === "webhook-claim") await barrier("claimed");
    if (mode === "webhook-stale") {
      await barrier("claimed");
      send("done", {
        finished: await finishDelivery(
          d,
          1,
          c.claimToken!,
          c.attempts,
          200,
          "stale"
        ),
      });
      return;
    }
    // Local mock receiver persists its idempotency decision independently of sender ACK.
    // Every arrival is counted, but the stable delivery ID applies its effect once.
    await pool.query(
      "INSERT INTO fixture_receiver(deliveryId,arrivals) VALUES(?,1) ON DUPLICATE KEY UPDATE arrivals=arrivals+1",
      [c.deliveryId]
    );
    if (mode === "webhook-accepted")
      await barrier("accepted", { deliveryId: c.deliveryId });
    assert.equal(
      await finishDelivery(
        d,
        1,
        c.claimToken!,
        c.attempts,
        200,
        "local receiver accepted"
      ),
      true
    );
    send("done", { deliveryId: c.deliveryId });
  } else {
    await runWithTenant(
      {
        id: database,
        hosts: [],
        databaseUrl: uri,
        storageRoot: "unused",
        env: {},
      },
      async () => {
        if (mode === "projection-midcommit")
          await withDatabaseTransaction(async () => {
            const tx = await db();
            await tx.execute(
              sql`SELECT id FROM daily_report_postings WHERE id=1 FOR UPDATE`
            );
            assert.ok(await recomputeProject(1));
            await barrier("uncommitted");
            await tx.execute(
              sql`UPDATE daily_report_postings SET recomputedAt=CURRENT_TIMESTAMP WHERE id=1`
            );
          });
        else await drainDailyPostingRecomputes();
      }
    );
    send("done");
  }
}
main()
  .then(async () => {
    await closeTenantDatabases();
    await pool.end();
    process.disconnect?.();
  })
  .catch(async () => {
    send("failure", { mode });
    await closeTenantDatabases().catch(() => {});
    await pool.end().catch(() => {});
    process.exit(1);
  });
