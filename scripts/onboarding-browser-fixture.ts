/** Disposable loopback-only customer-onboarding browser fixture. */
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { mkdir, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
if (process.env.POSTING_TEST_MYSQL !== "mysql://root@127.0.0.1:33079")
  throw new Error("Explicit disposable loopback server required");
const root = path.resolve(process.argv[2] || "../round4-onboarding-fixture");
await mkdir(root, { recursive: true });
const database = "keystone_onboarding_browser_" + Date.now();
const admin = await mysql.createConnection(process.env.POSTING_TEST_MYSQL);
await admin.query(`CREATE DATABASE \`${database}\``);
await admin.end();
const databaseUrl = process.env.POSTING_TEST_MYSQL + "/" + database;
const db = await mysql.createConnection(databaseUrl);
try {
  await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
  await writeFile(
    path.join(root, "fixture.json"),
    JSON.stringify(
      {
        database,
        databaseUrl,
        root,
        origin: "http://localhost:3114",
        port: 3114,
        email: "synthetic-admin@example.invalid",
        password: randomBytes(24).toString("hex"),
      },
      null,
      2
    ),
    { flag: "wx", mode: 0o600 }
  );
  console.log("Created isolated onboarding fixture");
} finally {
  await db.end();
}
