import { it, expect, describe } from "vitest";
import { createTenantPool } from "./tenantPool";

const enabled =
  process.env.POSTING_TEST_MYSQL === "mysql://root@127.0.0.1:33079";
(enabled ? describe : describe.skip)(
  "bounded company connection admission",
  () => {
    it("rejects excess queued work, keeps another company responsive, and drains after release", async () => {
      const first = createTenantPool(process.env.POSTING_TEST_MYSQL!).promise();
      const other = createTenantPool(process.env.POSTING_TEST_MYSQL!).promise();
      const holders = [];
      try {
        for (let i = 0; i < 5; i++) holders.push(await first.getConnection());
        // Promise handlers attached immediately; queued callbacks release connections in turn.
        const pending = Array.from({ length: 100 }, () =>
          first.getConnection().then(async connection => {
            try {
              const [rows] = await connection.query<any[]>("SELECT 1 ok");
              return rows[0].ok;
            } finally {
              connection.release();
            }
          })
        );
        const settled = Promise.allSettled(pending);
        await expect(first.getConnection()).rejects.toThrow(
          "Queue limit reached"
        );
        const [independent] = await other.query<any[]>("SELECT 2 ok");
        expect(independent[0].ok).toBe(2);
        holders.splice(0).forEach(connection => connection.release());
        expect(
          (await settled).every(
            result => result.status === "fulfilled" && result.value === 1
          )
        ).toBe(true);
        const [after] = await first.query<any[]>("SELECT 3 ok");
        expect(after[0].ok).toBe(3);
      } finally {
        holders.forEach(connection => connection.release());
        await first.end();
        await other.end();
      }
    }, 120_000);
  }
);
