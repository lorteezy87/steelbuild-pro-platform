/**
 * Shared setup for the end-to-end checks: a fresh database, the built app in local mode, a real browser signed
 * in as a project manager, and the same API the screens call. Each check gets its own database and port and
 * removes both when it ends, pass or fail.
 *
 *   const run = await startLocalApp("ifc");
 *   await run.check(async ({ page, api, q, ok, origin }) => { ... });
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { chromium } from "playwright";
import superjson from "superjson";

// fetch() refuses a short list of ports outright ("bad port"); two of them, 4045 and 4190, sit in this range.
const FETCH_BLOCKED_PORTS = new Set([4045, 4190]);
function freePortGuess() {
  for (;;) {
    const port = 3900 + Math.floor(Math.random() * 300);
    if (!FETCH_BLOCKED_PORTS.has(port)) return port;
  }
}

export async function startLocalApp(name, { env = {}, viewport } = {}) {
  const base = process.env.POSTING_TEST_MYSQL;
  if (!base) {
    console.error(
      "Set POSTING_TEST_MYSQL to a MySQL server this check may create a database on."
    );
    process.exit(2);
  }
  const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
  if (evidence) mkdirSync(evidence, { recursive: true });
  const database = `sbp_e2e_${name}_${Date.now()}`,
    port = freePortGuess(),
    origin = `http://localhost:${port}`;
  const work = mkdtempSync(path.join(tmpdir(), `sbp-${name}-`));
  const c = await mysql.createConnection(base);
  await c.query(`CREATE DATABASE \`${database}\``);
  await c.end();
  const url = `${base}/${database}`;
  const db = await mysql.createConnection(url);
  await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
  const server = spawn(process.execPath, ["dist/index.js"], {
    env: {
      ...process.env,
      DATABASE_URL: url,
      LOCAL_MODE: "true",
      LOCAL_DATA_DIR: path.join(work, "data"),
      PORT: String(port),
      NODE_ENV: "production",
      // A check may need the address the app is on (for a sign-in to come back to).
      ...(typeof env === "function" ? env(origin) : env),
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const q = async (sql, p = []) => (await db.query(sql, p))[0];
  let steps = 0;
  const ok = label => {
    steps++;
    console.log(`ok  ${label}`);
  };

  async function check(body) {
    let failed = false,
      page,
      context;
    const errors = [];
    try {
      for (let n = 0; n < 200; n++) {
        try {
          await fetch(origin);
          break;
        } catch {
          await new Promise(r => setTimeout(r, 150));
        }
      }
      context = await chromium.launchPersistentContext(path.join(work, "p"), {
        channel: process.env.E2E_BROWSER_CHANNEL || undefined,
        executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
        headless: true,
        viewport: viewport ?? { width: 1600, height: 1000 },
        acceptDownloads: true,
      });
      page = context.pages()[0];
      page.setDefaultTimeout(20000);
      page.on("pageerror", e => errors.push(e.message));
      page.on("response", async r => {
        if (r.status() >= 400 && r.url().includes("/api/trpc"))
          console.error(
            "refused",
            r.status(),
            (await r.text().catch(() => "")).slice(0, 300)
          );
      });
      await context.request.post(`${origin}/api/local/login`, {
        data: {
          email: "pm@example.invalid",
          password: randomBytes(24).toString("hex"),
          name: "Pat Manager",
        },
      });
      const api = createTRPCProxyClient({
        links: [
          httpBatchLink({
            url: `${origin}/api/trpc`,
            transformer: superjson,
            fetch: async (i, init) =>
              fetch(i, {
                ...init,
                headers: {
                  ...init?.headers,
                  cookie: (await context.cookies())
                    .map(k => `${k.name}=${k.value}`)
                    .join("; "),
                },
              }),
          }),
        ],
      });
      await body({ page, context, api, q, ok, origin, work, errors });
      if (errors.length)
        throw new Error(`the pages threw script errors: ${errors.join(" | ")}`);
      console.log(`\n${name}: ${steps} checks passed.`);
    } catch (e) {
      failed = true;
      console.error(`\nFAILED after ${steps} check(s)`);
      console.error(e);
      if (evidence)
        await page
          ?.screenshot({
            path: path.join(evidence, `${name}-failure.png`),
            fullPage: true,
          })
          .catch(() => {});
    } finally {
      await context?.close().catch(() => {});
      server.kill();
      await db.end();
      const x = await mysql.createConnection(base);
      await x.query(`DROP DATABASE IF EXISTS \`${database}\``);
      await x.end();
      rmSync(work, { recursive: true, force: true });
    }
    process.exit(failed ? 1 : 0);
  }
  return { check, origin, q };
}
