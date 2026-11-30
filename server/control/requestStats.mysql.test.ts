import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WINDOW_MS, type StatRow } from "../_core/requestStats";
import {
  addRequestStats,
  ensureControlSchema,
  readRequestStats,
} from "./store";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const schema = `sbpstats${randomBytes(3).toString("hex")}`;
const url = `${admin}/${schema}`;

describe.skipIf(!enabled)("request numbers in the control database", () => {
  let pool: mysql.Pool;
  beforeAll(async () => {
    await ensureControlSchema(url);
    pool = mysql.createPool({ uri: url, connectionLimit: 2 });
  });
  afterAll(async () => {
    await pool.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await pool.end();
  });

  it("adds two processes' counts into one row per company and window", async () => {
    const at = Math.floor(Date.now() / WINDOW_MS) * WINDOW_MS;
    const row = (
      company: string,
      requests: number,
      errors: number
    ): StatRow => ({
      windowStart: at,
      company,
      requests,
      errors,
      refused: 1,
      msTotal: requests * 10,
      bands: [requests, 0, 0, 0, 0, 0, 0, errors],
    });
    await Promise.all([
      addRequestStats([row("fmsteel", 10, 1), row("other", 3, 0)], pool),
      addRequestStats([row("fmsteel", 5, 2)], pool),
    ]);
    const rows = await readRequestStats(at, pool);
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.company === "fmsteel")).toEqual({
      windowStart: at,
      company: "fmsteel",
      requests: 15,
      errors: 3,
      refused: 2,
      msTotal: 150,
      bands: [15, 0, 0, 0, 0, 0, 0, 3],
    });
    expect(await readRequestStats(at + WINDOW_MS, pool)).toEqual([]);
  });
});
