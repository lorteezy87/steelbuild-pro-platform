import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companyUsage, mondayOf } from "./usage";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const schema = `sbpusage${randomBytes(3).toString("hex")}`;
// Monday 2026-11-30 is the current week; the report looks back 4 weeks from 2026-11-09.
const TODAY = "2026-12-02";

describe("mondayOf", () => {
  it("gives the Monday on or before the day", () => {
    expect(mondayOf("2026-12-02")).toBe("2026-11-30");
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
  });
});

describe.skipIf(!enabled)("company usage on MySQL", () => {
  let db: mysql.Connection;
  beforeAll(async () => {
    const root = await mysql.createConnection(admin);
    await root.query(`CREATE DATABASE \`${schema}\``);
    await root.end();
    db = await mysql.createConnection({
      uri: `${admin}/${schema}`,
      timezone: "Z",
    });
    await db.query("SET time_zone = '+00:00'");
    await db.query(
      "CREATE TABLE users (id INT PRIMARY KEY, openId VARCHAR(64), isActive TINYINT(1), lastSignedIn TIMESTAMP)"
    );
    await db.query(
      "CREATE TABLE projects (id INT PRIMARY KEY, state VARCHAR(16), code VARCHAR(32) NULL)"
    );
    await db.query(
      "CREATE TABLE activities (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NULL, createdAt TIMESTAMP)"
    );
    await db.query(
      "CREATE TABLE daily_reports (id INT AUTO_INCREMENT PRIMARY KEY, projectId INT, reportDate DATE, status VARCHAR(16))"
    );
    await db.query(
      "CREATE TABLE time_entries (id INT AUTO_INCREMENT PRIMARY KEY, entryDate DATE, hours DOUBLE)"
    );
  });
  afterAll(async () => {
    await db.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await db.end();
  });

  it("reports zeros for a company that has done nothing", async () => {
    const usage = await companyUsage(db, TODAY, 4);
    expect(usage).toMatchObject({
      people: 0,
      signedInEver: 0,
      activeJobs: 0,
      firstAction: null,
      lastAction: null,
      weeksInARow: 0,
    });
    expect(usage.weeks.map(w => w.weekStart)).toEqual([
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect(usage.weeks.every(w => !w.activePeople && !w.hours)).toBe(true);
  });

  it("counts people, jobs and each week from the records", async () => {
    await db.query(
      `INSERT INTO users VALUES
        (1,'oidc|a',1,'2026-12-01 15:00:00'),
        (2,'oidc|b',1,'2026-11-10 15:00:00'),
        (3,'local:c',1,'2026-12-01 15:00:00'),
        (4,'oidc|d',0,'2026-12-01 15:00:00'),
        (5,'oidc|e',1,'2026-09-01 15:00:00')`
    );
    await db.query(
      "INSERT INTO projects (id, state, code) VALUES (1,'active',NULL),(2,'active','26-101'),(3,'closed',NULL),(4,'draft',NULL),(5,'active','EXAMPLE')"
    );
    await db.query(
      `INSERT INTO activities (userId, createdAt) VALUES
        (1,'2026-10-01 12:00:00'),
        (1,'2026-11-09 08:00:00'),(1,'2026-11-10 08:00:00'),(2,'2026-11-15 23:00:00'),
        (1,'2026-11-18 08:00:00'),(NULL,'2026-11-18 09:00:00'),
        (2,'2026-11-24 08:00:00'),
        (1,'2026-12-01 08:00:00')`
    );
    await db.query(
      `INSERT INTO daily_reports (projectId, reportDate, status) VALUES
        (1,'2026-11-09','approved'),(1,'2026-11-10','submitted'),(2,'2026-11-10','approved'),
        (1,'2026-11-17','approved'),(1,'2026-11-18','draft'),
        (1,'2026-11-25','rejected'),
        (2,'2026-12-01','submitted'),
        (1,'2026-11-08','approved')`
    );
    await db.query(
      `INSERT INTO time_entries (entryDate, hours) VALUES
        ('2026-11-09',8),('2026-11-15',7.5),('2026-11-16',8),('2026-12-06',4),('2026-12-07',9)`
    );
    const usage = await companyUsage(db, TODAY, 4);
    expect(usage).toMatchObject({
      people: 4,
      signedInEver: 3,
      signedIn7: 1,
      signedIn30: 2,
      activeJobs: 2,
      firstAction: "2026-10-01",
      lastAction: "2026-12-01",
    });
    expect(usage.weeks).toEqual([
      {
        weekStart: "2026-11-09",
        activePeople: 2,
        dailyReports: 3,
        jobsReporting: 2,
        hours: 15.5,
      },
      {
        weekStart: "2026-11-16",
        activePeople: 1,
        dailyReports: 1,
        jobsReporting: 1,
        hours: 8,
      },
      {
        weekStart: "2026-11-23",
        activePeople: 1,
        dailyReports: 1,
        jobsReporting: 1,
        hours: 0,
      },
      {
        weekStart: "2026-11-30",
        activePeople: 1,
        dailyReports: 1,
        jobsReporting: 1,
        hours: 4,
      },
    ]);
    // Three full weeks before the current one each had a person and a report.
    expect(usage.weeksInARow).toBe(3);
  });

  it("stops the run of weeks at the first week with no report", async () => {
    await db.query("DELETE FROM daily_reports WHERE reportDate = '2026-11-17'");
    expect((await companyUsage(db, TODAY, 4)).weeksInARow).toBe(1);
  });
});
