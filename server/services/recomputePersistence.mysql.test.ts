import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql, { type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { persistTaskProjection } from "./recomputePersistence";
const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("projection CAS on isolated MySQL", () => {
  let connection: Connection;
  let other: Connection;
  const name = `keystone_projection_test_${Date.now()}`;
  const before = {
    id: 1,
    plannedTons: 10,
    erectedTons: 1,
    plannedPieces: 10,
    erectedPieces: 1,
    budgetCost: 100,
    percentComplete: 10,
  };
  beforeAll(async () => {
    connection = await mysql.createConnection(url!);
    await connection.query(`CREATE DATABASE ${name}`);
    await connection.query(`USE ${name}`);
    await connection.query(
      "CREATE TABLE tasks (id INT PRIMARY KEY,plannedTons DOUBLE,erectedTons DOUBLE,plannedPieces INT,erectedPieces INT,budgetCost DOUBLE,percentComplete DOUBLE)"
    );
    await connection.query("INSERT INTO tasks VALUES (1,10,1,10,1,100,10)");
    other = await mysql.createConnection(url!);
    await other.query(`USE ${name}`);
  });
  afterAll(async () => {
    await other?.end();
    if (connection) {
      await connection.query(`DROP DATABASE ${name}`);
      await connection.end();
    }
  });
  it("rejects stale snapshot after second connection posts quantities, then recomputes from fresh state", async () => {
    await other.query(
      "UPDATE tasks SET erectedTons=erectedTons+2,erectedPieces=erectedPieces+2 WHERE id=1"
    );
    await expect(
      persistTaskProjection(
        drizzle(connection),
        before,
        { ...before, percentComplete: 20 },
        false
      )
    ).rejects.toThrow("retry recomputation");
    const [rows] = await connection.query<any[]>(
      "SELECT * FROM tasks WHERE id=1"
    );
    expect(rows[0].erectedTons).toBe(3);
    expect(rows[0].erectedPieces).toBe(3);
    expect(rows[0].percentComplete).toBe(10);
    await persistTaskProjection(
      drizzle(connection),
      rows[0],
      { ...rows[0], percentComplete: 30 },
      false
    );
    const [fresh] = await connection.query<any[]>(
      "SELECT * FROM tasks WHERE id=1"
    );
    expect(fresh[0].erectedTons).toBe(3);
    expect(fresh[0].erectedPieces).toBe(3);
    expect(fresh[0].percentComplete).toBe(30);
  });
});
