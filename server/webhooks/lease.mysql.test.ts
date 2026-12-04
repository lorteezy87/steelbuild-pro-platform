import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { claimDelivery, finishDelivery } from "./lease";
import { createDeliveryQueue } from "./queue";
const mocks = vi.hoisted(() => ({ db: vi.fn(), post: vi.fn() }));
vi.mock("../db", () => ({ db: mocks.db }));
vi.mock("./target", () => ({ postWebhook: mocks.post }));
import { attemptDelivery, retryDueDeliveries } from "./dispatcher";

// Explicit disposable local server only; never use DATABASE_URL or an application database.
const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079" ||
  process.env.WEBHOOK_MYSQL_TEST === "1";
describe.skipIf(!enabled)(
  "webhook durable claims on disposable MySQL with mock-only transport",
  () => {
    let admin: mysql.Connection;
    let pool: mysql.Pool;
    let d: ReturnType<typeof drizzle>;
    const database = `webhook_lease_test_${process.pid}_${Date.now()}`;
    beforeAll(async () => {
      admin = await mysql.createConnection("mysql://root@127.0.0.1:33079");
      await admin.query(`CREATE DATABASE \`${database}\``);
      pool = mysql.createPool({
        host: "127.0.0.1",
        port: 33079,
        user: "root",
        database,
        connectionLimit: 8,
        timezone: "Z",
      });
      d = drizzle(pool);
      mocks.db.mockResolvedValue(d);
      await pool.query(
        "CREATE TABLE webhooks (id INT PRIMARY KEY, name VARCHAR(128), url VARCHAR(1000), secret VARCHAR(128), events JSON, isActive BOOLEAN, createdBy INT, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
      );
      await pool.query(
        "CREATE TABLE webhook_deliveries (id INT PRIMARY KEY, webhookId INT, deliveryId VARCHAR(64), event VARCHAR(64), payload JSON, status VARCHAR(16), attempts INT, responseCode INT, responseBody VARCHAR(1000), nextAttemptAt TIMESTAMP NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP )"
      );
      for (const statement of readFileSync(
        new URL(
          "../../drizzle/0015_webhook_delivery_leases.sql",
          import.meta.url
        ),
        "utf8"
      ).split("--> statement-breakpoint"))
        await pool.query(statement);
      await pool.query(
        "INSERT INTO webhooks (id,name,url,secret,events,isActive) VALUES (1,'mock','https://never-sent.example.com','secret',JSON_ARRAY('*'),true)"
      );
    });
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE \`${database}\``);
        await admin.end();
      }
    });
    beforeEach(async () => {
      await pool.query("DELETE FROM webhook_deliveries");
      await pool.query(
        "INSERT INTO webhook_deliveries (id,webhookId,deliveryId,event,payload,status,attempts,nextAttemptAt) VALUES (1,1,'stable-delivery-id','test',JSON_OBJECT('deliveryId','stable-delivery-id'),'pending',0,CURRENT_TIMESTAMP)"
      );
      mocks.post.mockReset();
      mocks.post.mockResolvedValue({ status: 200, text: "ok" });
    });
    const expire = () =>
      pool.query(
        "UPDATE webhook_deliveries SET leaseExpiresAt=DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 SECOND), nextAttemptAt=CURRENT_TIMESTAMP WHERE id=1"
      );
    const row = async () => {
      const [rows] = await pool.query<any[]>(
        "SELECT * FROM webhook_deliveries WHERE id=1"
      );
      return rows[0];
    };
    it("twenty concurrent workers get one token and consume attempt before network", async () => {
      mocks.post.mockImplementation(async () => {
        expect((await row()).attempts).toBe(1);
        expect((await row()).claimToken).toBeTruthy();
        return { status: 200, text: "ok" };
      });
      await Promise.all(Array.from({ length: 20 }, () => attemptDelivery(1)));
      expect(mocks.post).toHaveBeenCalledTimes(1);
      expect((await row()).status).toBe("success");
    });
    it("expired claim reclaimed and stale completion fenced; live manual reset cannot steal", async () => {
      const first = await claimDelivery(d, 1);
      expect(first).toBeTruthy();
      expect(await claimDelivery(d, 1, true)).toBeNull();
      expect((await row()).attempts).toBe(1);
      await expire();
      const second = await claimDelivery(d, 1);
      expect(second?.attempts).toBe(2);
      expect(
        await finishDelivery(d, 1, first!.claimToken!, 1, 200, "stale")
      ).toBe(false);
      expect(
        await finishDelivery(d, 1, second!.claimToken!, 2, 200, "fresh")
      ).toBe(true);
      expect((await row()).responseBody).toBe("fresh");
    });
    it("database connection loss does not release ownership; recovery uses persisted lease", async () => {
      const connection = await mysql.createConnection({
        host: "127.0.0.1",
        port: 33079,
        user: "root",
        database,
      });
      const first = await claimDelivery(drizzle(connection), 1);
      connection.destroy();
      expect(await claimDelivery(d, 1)).toBeNull();
      await expire();
      const recovered = await claimDelivery(d, 1);
      expect(recovered?.attempts).toBe(2);
      expect(
        await finishDelivery(d, 1, first!.claimToken!, 1, 200, "late")
      ).toBe(false);
    });
    it("crash after remote acceptance before ACK permits duplicate with same delivery ID", async () => {
      const first = await claimDelivery(d, 1);
      // Model remote acceptance followed by process crash: no database completion.
      const acceptedId = first!.deliveryId;
      await expire();
      await retryDueDeliveries();
      expect(mocks.post).toHaveBeenCalledTimes(1);
      expect(mocks.post.mock.calls[0][1]["X-SteelBuild-Delivery-Id"]).toBe(
        acceptedId
      );
      expect((await row()).attempts).toBe(2);
      expect((await row()).status).toBe("success");
    });
    it("five crashed claims dead-letter instead of retrying forever, explicit reset preserves identity", async () => {
      for (let attempt = 1; attempt <= 5; attempt++) {
        expect((await claimDelivery(d, 1))?.attempts).toBe(attempt);
        await expire();
      }
      await retryDueDeliveries();
      expect((await row()).status).toBe("failed");
      expect(mocks.post).not.toHaveBeenCalled();
      await attemptDelivery(1, true);
      expect((await row()).status).toBe("success");
      expect((await row()).deliveryId).toBe("stable-delivery-id");
      expect((await row()).attempts).toBe(1);
    });
    it("failed transport schedules bounded backoff and expired owner cannot ACK even without replacement", async () => {
      mocks.post.mockRejectedValue(new Error("mock failure"));
      await attemptDelivery(1);
      const failed = await row();
      expect(failed.attempts).toBe(1);
      expect(failed.status).toBe("pending");
      expect(failed.claimToken).toBeNull();
      const [delay] = await pool.query<any[]>(
        "SELECT TIMESTAMPDIFF(SECOND,CURRENT_TIMESTAMP,nextAttemptAt) AS seconds FROM webhook_deliveries WHERE id=1"
      );
      expect(delay[0].seconds).toBeGreaterThan(45);
      await d.execute(
        sql`UPDATE webhook_deliveries SET nextAttemptAt=CURRENT_TIMESTAMP WHERE id=1`
      );
      const claim = await claimDelivery(d, 1);
      await expire();
      expect(
        await finishDelivery(d, 1, claim!.claimToken!, 2, 200, "expired")
      ).toBe(false);
    });
    it("queue overflow remains pending in MySQL and can be recovered by the poller", async () => {
      for (let id = 2; id <= 120; id++)
        await pool.query(
          "INSERT INTO webhook_deliveries (id,webhookId,deliveryId,event,payload,status,attempts,nextAttemptAt) VALUES (?,1,?,'test',JSON_OBJECT(),'pending',0,CURRENT_TIMESTAMP)",
          [id, `stable-${id}`]
        );
      const queue = createDeliveryQueue();
      let release!: () => void;
      const gate = new Promise<void>(r => (release = r));
      mocks.post.mockImplementation(async () => {
        await gate;
        return { status: 200, text: "ok" };
      });
      const accepted = Array.from({ length: 120 }, (_, i) =>
        queue.offer(() => attemptDelivery(i + 1))
      );
      expect(accepted.filter(Boolean)).toHaveLength(104);
      const [overflow] = await pool.query<any[]>(
        "SELECT COUNT(*) AS count FROM webhook_deliveries WHERE id > 104 AND status='pending' AND attempts=0"
      );
      expect(overflow[0].count).toBe(16);
      release();
      // Wait for the queue to empty, not for a fixed time: 104 deliveries each make several database calls,
      // and on a busy CI runner that took longer than the 2 seconds this used to allow.
      const deadline = Date.now() + 45_000;
      while (
        (queue.state().active || queue.state().waiting) &&
        Date.now() < deadline
      )
        await new Promise(r => setTimeout(r, 20));
      expect(queue.state()).toEqual({ active: 0, waiting: 0 });
      await retryDueDeliveries();
      const [remaining] = await pool.query<any[]>(
        "SELECT COUNT(*) AS count FROM webhook_deliveries WHERE status <> 'success'"
      );
      expect(remaining[0].count).toBe(0);
      expect(mocks.post).toHaveBeenCalledTimes(120);
    }, 90_000);
  }
);
