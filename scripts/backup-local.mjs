import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, cpSync, existsSync } from "node:fs";
import path from "node:path";
import { startLocalDatabase } from "./local-database.mjs";

const url = new URL(process.env.DATABASE_URL);
if (process.env.LOCAL_MODE !== "true" || url.pathname !== "/steelbuild_local")
  throw new Error(
    "This backup script is for the local steelbuild_local database."
  );
const stop = await startLocalDatabase();
try {
  const root = path.resolve(process.env.LOCAL_DATA_DIR || "local-data");
  const destination = path.join(
    root,
    "backups",
    new Date().toISOString().replaceAll(":", "-")
  );
  mkdirSync(destination, { recursive: true });
  const sql = execFileSync(
    "wsl",
    [
      "-d",
      "Ubuntu",
      "-u",
      "root",
      "--",
      "mysqldump",
      "--single-transaction",
      "--no-tablespaces",
      "--set-gtid-purged=OFF",
      "steelbuild_local",
    ],
    { maxBuffer: 512 * 1024 * 1024 }
  );
  writeFileSync(path.join(destination, "database.sql"), sql, { mode: 0o600 });
  if (existsSync(path.join(root, "uploads")))
    cpSync(path.join(root, "uploads"), path.join(destination, "uploads"), {
      recursive: true,
    });
  console.log(
    `Backup saved to ${destination}. Keep this folder private; it includes account password hashes and project files.`
  );
} finally {
  stop();
}
