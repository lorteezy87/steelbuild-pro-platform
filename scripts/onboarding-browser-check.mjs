/**
 * Reproduce from repository root after npm run build (disposable MySQL at port 33079):
 * PowerShell: $env:POSTING_TEST_MYSQL='mysql://root@127.0.0.1:33079'
 * node node_modules/tsx/dist/cli.mjs scripts/onboarding-browser-fixture.ts ../fresh-onboarding-fixture
 * node scripts/onboarding-browser-check.mjs ../fresh-onboarding-fixture/fixture.json ../round4-review
 * Requires Playwright and installed Microsoft Edge. Use a new fixture directory each run.
 * Uses only synthetic local data; live hosted OAuth is intentionally not exercised.
 */
import { chromium } from "playwright";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { spawn } from "node:child_process";
const config = JSON.parse(
  await readFile(
    process.argv[2] || "../round4-onboarding-fixture/fixture.json",
    "utf8"
  )
);
assert.equal(config.origin, "http://localhost:3114");
assert.match(config.database, /^keystone_onboarding_browser_\d+$/);
const evidence = path.resolve(process.argv[3] || "../round4-review");
await mkdir(path.join(evidence, "screenshots"), { recursive: true });
const results = [],
  errors = [];
let context, page;
let occupied = false;
try {
  await fetch(config.origin);
  occupied = true;
} catch {}
assert.equal(occupied, false);
const server = spawn(process.execPath, ["dist/index.js"], {
  env: {
    ...process.env,
    DATABASE_URL: config.databaseUrl,
    LOCAL_MODE: "true",
    LOCAL_DATA_DIR: path.join(config.root, "local-data"),
    PORT: "3114",
    NODE_ENV: "production",
  },
  stdio: "ignore",
  windowsHide: true,
});
const db = await mysql.createConnection(config.databaseUrl);
const rows = async sql => (await db.query(sql))[0];
const record = (name, detail) => {
  results.push({ name, status: "passed", detail });
  console.log("PASS " + name);
};
const waitText = value =>
  page.getByText(value, { exact: false }).first().waitFor();
const field = (label, selector = "input") =>
  page.getByText(label, { exact: true }).locator("..").locator(selector);
const api = () =>
  createTRPCProxyClient({
    links: [
      httpBatchLink({
        url: config.origin + "/api/trpc",
        transformer: superjson,
        fetch: async (url, init) =>
          fetch(url, {
            ...init,
            headers: {
              ...init?.headers,
              cookie: (await context.cookies())
                .map(c => `${c.name}=${c.value}`)
                .join("; "),
            },
          }),
      }),
    ],
  });
try {
  for (let n = 0; n < 100; n++) {
    try {
      await fetch(config.origin);
      break;
    } catch {
      await new Promise(r => setTimeout(r, 200));
    }
  }
  context = await chromium.launchPersistentContext(
    path.join(config.root, "browser-profile"),
    {
      channel: "msedge",
      headless: true,
      viewport: { width: 1440, height: 1000 },
    }
  );
  page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(30000);
  page.on("pageerror", e => errors.push(e.message));
  const login = await context.request.post(config.origin + "/api/local/login", {
    data: {
      email: config.email,
      password: config.password,
      name: "Synthetic Customer Admin",
    },
  });
  assert.equal(login.status(), 200, await login.text());
  await page.goto(config.origin + "/");
  await page
    .getByRole("link", { name: "Start company setup", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Getting started", exact: true })
    .waitFor();
  await page
    .getByLabel("Company name", { exact: true })
    .fill("Synthetic Steel Customer");
  await page
    .getByLabel("Company timezone", { exact: true })
    .fill("America/Phoenix");
  await page
    .getByRole("button", { name: "Save company details", exact: true })
    .click();
  await waitText("Company setup saved");
  await page.reload();
  assert.equal(
    await page.getByLabel("Company name", { exact: true }).inputValue(),
    "Synthetic Steel Customer"
  );
  assert.equal((await api().onboarding.status.query()).checklist.profile, true);
  await waitText("Billing is disabled. No payment setup is required.");
  record(
    "company setup and resume",
    "UI saved name/timezone; reload and real API confirmed persistence; billing disabled with no payment setup"
  );
  await page
    .getByRole("button", { name: "Create first job", exact: true })
    .click();
  await field("Job number").fill("ONBOARD-1");
  await field("Name *").fill("Customer first erection job");
  await page.getByRole("button", { name: "Create job", exact: true }).click();
  await page.waitForURL(/\/jobs\/\d+$/);
  const [job] = await rows(
    "SELECT id,name FROM projects WHERE code='ONBOARD-1'"
  );
  assert.equal(job.name, "Customer first erection job");
  await page.goto(config.origin + "/getting-started");
  await page
    .getByRole("link", { name: "Open daily reports", exact: true })
    .click();
  await page.getByRole("button", { name: "New report", exact: true }).click();
  await field("Work performed", "textarea").fill(
    "First customer daily report from the onboarding guide"
  );
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  // A report with no crew lines is flagged before it goes; the guide's first report has none.
  await waitText("No crew on the report.");
  await page
    .getByRole("button", { name: "Submit anyway", exact: true })
    .click();
  await page.getByRole("button", { name: "Approve", exact: true }).waitFor();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page
    .getByRole("button", { name: "Approve & post", exact: true })
    .click();
  await waitText("Posted to time entries");
  assert.equal(
    (await rows("SELECT status FROM daily_reports"))[0].status,
    "approved"
  );
  await page.goto(config.origin + "/getting-started");
  await waitText("First approved daily report");
  assert.equal(
    (await api().onboarding.status.query()).checklist.dailyReport,
    true
  );
  await page.screenshot({
    path: path.join(evidence, "screenshots", "onboarding-admin-desktop.png"),
    fullPage: true,
  });
  record(
    "first job and approved daily report",
    "Created real job through drawer; followed guide into new report; submitted and approved through UI; persisted approved checklist"
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: path.join(evidence, "screenshots", "onboarding-admin-mobile.png"),
    fullPage: true,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    ),
    "Mobile guide must not overflow"
  );
  record(
    "mobile setup layout",
    "390px viewport; no document horizontal overflow"
  );
  const user = await api().admin.users.create.mutate({
    name: "Synthetic Foreman",
    email: "foreman@example.invalid",
    localPassword: config.password,
    accessType: "team_member",
  });
  // Role scope is fixture data; real application authentication and reads follow.
  await db.query(
    "INSERT INTO role_assignments(userId,roleId,scopeType,scopeId) SELECT ?,id,'project',? FROM security_roles WHERE `key`='foreman'",
    [user.id, job.id]
  );
  await context.clearCookies();
  const memberLogin = await context.request.post(
    config.origin + "/api/local/login",
    { data: { email: "foreman@example.invalid", password: config.password } }
  );
  assert.equal(memberLogin.status(), 200);
  await page.goto(config.origin + "/getting-started");
  await waitText("Your next steps");
  await waitText("Foremen:");
  await waitText("Reviewers:");
  await waitText("Customer first erection job");
  assert.equal(
    await page.getByLabel("Company name", { exact: true }).count(),
    0
  );
  await page.screenshot({
    path: path.join(evidence, "screenshots", "onboarding-member-mobile.png"),
    fullPage: true,
  });
  record(
    "member role guide",
    "Real nonadmin session sees scoped job and foreman/reviewer instructions without company controls"
  );
  await context.clearCookies();
  await page.goto(config.origin + "/join");
  await waitText("missing its access code");
  record(
    "public join missing token",
    "Unauthenticated join renders before normal sign-in gate"
  );
  await page.goto(config.origin + "/join#token=bad-token");
  await page
    .getByRole("button", { name: "Continue with invitation", exact: true })
    .waitFor();
  assert.equal(new URL(page.url()).hash, "");
  await page
    .getByRole("button", { name: "Continue with invitation", exact: true })
    .click();
  await page.getByRole("alert").waitFor();
  record(
    "public join invalid token",
    "Secret fragment removed from address bar; server rejected malformed token and UI displayed an error"
  );
  await page.goto(config.origin + "/join?claimed=1");
  await waitText("Your access request is ready");
  await waitText("administrator needs to confirm your identity");
  await page
    .getByRole("button", { name: "Sign in after approval", exact: true })
    .waitFor();
  await page.screenshot({
    path: path.join(evidence, "screenshots", "onboarding-join-claimed.png"),
    fullPage: true,
  });
  record(
    "public join claimed state",
    "Claimed-state presentation explains administrator confirmation and subsequent sign-in; no membership/session assumed"
  );
  assert.deepEqual(errors, []);
  await writeFile(
    path.join(evidence, "ONBOARDING_BROWSER_RESULTS.json"),
    JSON.stringify(
      {
        results,
        pageErrors: errors,
        limitations: [
          "Live provider authentication and hosted invitation claim were not exercised by this local browser run; backend tests cover claim and approval.",
          "Claimed-state URL presentation was navigated directly, not reached via live OAuth.",
        ],
        browser: "Microsoft Edge headless",
      },
      null,
      2
    )
  );
  console.log(
    JSON.stringify({ passed: results.length, pageErrors: errors.length })
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({
        path: path.join(evidence, "screenshots", "onboarding-failure.png"),
        fullPage: true,
      })
      .catch(() => {});
    await writeFile(
      path.join(evidence, "onboarding-failure.txt"),
      await page
        .locator("body")
        .innerText()
        .catch(() => "")
    );
  }
  await writeFile(
    path.join(evidence, "ONBOARDING_BROWSER_RESULTS.json"),
    JSON.stringify(
      { results, pageErrors: errors, failure: String(error) },
      null,
      2
    )
  );
  throw error;
} finally {
  await context?.close();
  await db.end();
  server.kill();
}
