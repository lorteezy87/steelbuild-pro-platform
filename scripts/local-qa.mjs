import "dotenv/config";
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { startLocalDatabase } from "./local-database.mjs";
import { readFileSync, existsSync } from "node:fs";

const url = new URL(process.env.DATABASE_URL);
url.pathname = "/steelbuild_local_test";
process.env.DATABASE_URL = url.toString();
process.env.LOCAL_DATA_DIR = "../../work/local-qa-data";
process.env.LOCAL_MODE = "true";
process.env.PORT = "3108";
if (existsSync("../../work/local-qa-data/session-secret"))
  process.env.LOCAL_SESSION_SECRET = readFileSync(
    "../../work/local-qa-data/session-secret",
    "utf8"
  );
if (process.argv[2] === "server") {
  const stopDatabase = await startLocalDatabase();
  execFileSync(
    process.execPath,
    ["node_modules/drizzle-kit/bin.cjs", "migrate"],
    { stdio: "inherit" }
  );
  const child = spawn(process.execPath, ["dist/index.js"], {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  });
  child.on("exit", () => stopDatabase());
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => child.kill(signal));
} else if (process.argv[2] === "auth") {
  const base = "http://127.0.0.1:3108";
  const login = body =>
    fetch(base + "/api/local/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const account = {
    name: "Local QA",
    email: "qa@example.test",
    password: "Local-QA-only-9274!",
  };
  const result = await login(account);
  assert.equal(result.status, 200, await result.text());
  const cookie = result.headers.get("set-cookie").split(";")[0];
  assert.ok(result.headers.get("set-cookie").includes("HttpOnly"));
  assert.ok(result.headers.get("set-cookie").includes("SameSite=Strict"));
  const auth = await fetch(base + "/api/trpc/auth.me", {
    headers: { cookie },
  }).then(r => r.json());
  assert.equal(auth.result.data.json.email, account.email);
  assert.equal(
    (await login({ ...account, password: "a wrong password" })).status,
    401
  );
  assert.equal(
    (await login({ ...account, email: "other@example.test" })).status,
    401
  );
  assert.equal(
    (
      await fetch(base + "/api/local/login", {
        method: "POST",
        headers: {
          Origin: "https://example.org",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(account),
      })
    ).status,
    403
  );
  assert.equal((await fetch(base + "/manus-storage/test.txt")).status, 401);
  const out = await fetch(base + "/api/trpc/auth.logout", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ json: null }),
  });
  assert.equal(out.status, 200);
  assert.ok(out.headers.get("set-cookie").startsWith("webdev_app_session=;"));
  assert.ok(
    new Date(
      /Expires=([^;]+)/.exec(out.headers.get("set-cookie"))[1]
    ).getTime() < Date.now()
  );
  console.log(
    "PASS: setup/login, session, invalid password, closed registration, cross-origin rejection, private uploads, logout."
  );
} else {
  execFileSync(
    process.execPath,
    ["node_modules/tsx/dist/cli.mjs", ...process.argv.slice(2)],
    { stdio: "inherit", env: process.env }
  );
}
