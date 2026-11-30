import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findOrphans } from "./orphans";
import type { Relation } from "./relations";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const schema = `sbporph${randomBytes(3).toString("hex")}`;

const relations: Relation[] = [
  { table: "tasks", column: "projectId", parent: "projects" },
  { table: "tasks", column: "parentId", parent: "tasks" },
  {
    table: "grants",
    column: "scopeId",
    parent: "projects",
    when: { column: "scopeType", equals: "project" },
  },
  // Not in this database: reported as skipped, never an error.
  { table: "tasks", column: "calendarId", parent: "calendars" },
];

describe.skipIf(!enabled)("orphan check on MySQL", () => {
  let db: mysql.Connection;
  beforeAll(async () => {
    const root = await mysql.createConnection(admin);
    await root.query(`CREATE DATABASE \`${schema}\``);
    await root.end();
    db = await mysql.createConnection(`${admin}/${schema}`);
    await db.query("CREATE TABLE projects (id INT PRIMARY KEY)");
    await db.query(
      "CREATE TABLE tasks (id INT PRIMARY KEY, projectId INT NOT NULL, parentId INT NULL)"
    );
    await db.query(
      "CREATE TABLE grants (id INT PRIMARY KEY, scopeType VARCHAR(16) NOT NULL, scopeId INT NULL)"
    );
    await db.query("INSERT INTO projects VALUES (1)");
  });
  afterAll(async () => {
    await db.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await db.end();
  });

  it("finds nothing in clean data, and skips links this database does not have", async () => {
    await db.query("INSERT INTO tasks VALUES (10, 1, NULL), (11, 1, 10)");
    await db.query(
      "INSERT INTO grants VALUES (1, 'project', 1), (2, 'global', NULL), (3, 'workspace', 77)"
    );
    const report = await findOrphans(db, relations);
    expect(report.findings).toEqual([]);
    expect(report.checked).toBe(3);
    expect(report.skipped).toEqual(["tasks.calendarId"]);
  });

  it("counts rows pointing at nothing, by link, and changes no data", async () => {
    await db.query(
      "INSERT INTO tasks VALUES (20, 9, NULL), (21, 9, NULL), (22, 8, 999)"
    );
    await db.query("INSERT INTO grants VALUES (4, 'project', 55)");
    const before = await db.query("SELECT COUNT(*) AS n FROM tasks");
    const report = await findOrphans(db, relations);
    expect(report.findings).toEqual([
      {
        link: "tasks.projectId",
        parent: "projects",
        orphans: 3,
        missing: [8, 9],
        required: true,
      },
      {
        link: "tasks.parentId",
        parent: "tasks",
        orphans: 1,
        missing: [999],
        required: false,
      },
      {
        link: "grants.scopeId (scopeType=project)",
        parent: "projects",
        orphans: 1,
        missing: [55],
        required: false,
      },
    ]);
    expect(await db.query("SELECT COUNT(*) AS n FROM tasks")).toEqual(before);
  });
});
