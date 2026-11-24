import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

if (existsSync(".env"))
  throw new Error(
    ".env already exists; keep the existing database configuration."
  );
const password = randomBytes(32).toString("hex");
execFileSync(
  "wsl",
  ["-d", "Ubuntu", "-u", "root", "--", "systemctl", "start", "mysql"],
  { stdio: "inherit" }
);
execFileSync("wsl", ["-d", "Ubuntu", "-u", "root", "--", "mysql"], {
  input: `CREATE DATABASE steelbuild_local CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'steelbuild_local'@'localhost' IDENTIFIED BY '${password}';
GRANT ALL PRIVILEGES ON steelbuild_local.* TO 'steelbuild_local'@'localhost';`,
  stdio: ["pipe", "inherit", "inherit"],
});
writeFileSync(
  ".env",
  `LOCAL_MODE=true\nPORT=3107\nDATABASE_URL=mysql://steelbuild_local:${password}@127.0.0.1:3306/steelbuild_local\nLOCAL_DATA_DIR=./local-data\n`,
  { flag: "wx", mode: 0o600 }
);
execFileSync(
  process.execPath,
  ["node_modules/drizzle-kit/bin.cjs", "migrate"],
  { stdio: "inherit" }
);
console.log(
  "Local database ready. Start the app and create your administrator account in the browser."
);
