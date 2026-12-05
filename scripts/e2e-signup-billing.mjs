/**
 * End-to-end check of the path a new customer takes, in a real browser against the built app in shared-hosting
 * mode and a real MySQL: sign up on the front door, get a workspace, sign in, and pay for a plan.
 *
 *   signup form -> workspace database and trial created -> sign in through the sign-in provider
 *   -> first sign-in with the signup email becomes the administrator -> Billing shows the trial
 *   -> choose a plan -> payment page -> signed payment notice arrives -> the plan is active
 *
 * What is real: the built server, the signup, provisioning, sign-in and billing code, HTTPS in the browser,
 * secure cookies, the signature check on the payment notice, and MySQL.
 * What is a stand-in, run by this script on this machine: the sign-in provider (a small OpenID Connect
 * issuer) and Stripe (its API, its payment page and its webhook). This check therefore proves this app's
 * side of signup and billing. It does not prove Stripe's or the sign-in provider's own behaviour, or the
 * settings on the live server.
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-signup-billing.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import mysql from "mysql2/promise";
import { chromium } from "playwright";

const base = process.env.POSTING_TEST_MYSQL;
if (!base) {
  console.error(
    "Set POSTING_TEST_MYSQL to a MySQL server this check may create databases on."
  );
  process.exit(2);
}
const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (evidence) mkdirSync(evidence, { recursive: true });

const run = Date.now().toString(36).slice(-6);
const slug = `e2e${run}`;
const DOMAIN = "sbp-e2e.test";
const PLATFORM = `start.${DOMAIN}`;
const WORKSPACE = `${slug}.${DOMAIN}`;
const EMAIL = `owner-${run}@example.invalid`;
const ACCESS_CODE = randomBytes(12).toString("hex");
const WEBHOOK_SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const CLIENT_SECRET = randomBytes(16).toString("hex");
const controlSchema = `sbp_e2e_control_${run}`;
const companySchema = `sbp${slug}`;
const pick = () => 4100 + Math.floor(Math.random() * 800);
const appPort = pick(),
  tlsPort = appPort + 1000,
  stripePort = appPort + 2000;
const ISSUER = `https://localhost:${tlsPort}/idp`;
const work = mkdtempSync(path.join(tmpdir(), "sbp-signup-"));

let steps = 0;
const ok = label => {
  steps++;
  console.log(`ok  ${label}`);
};
const readBody = req =>
  new Promise(resolve => {
    const parts = [];
    req.on("data", p => parts.push(p));
    req.on("end", () => resolve(Buffer.concat(parts)));
  });
const json = (res, value, status = 200) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};

// ---- A certificate for this run, so the browser and the server both speak HTTPS as they do live. ----
const keyFile = path.join(work, "key.pem"),
  certFile = path.join(work, "cert.pem");
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-keyout",
    keyFile,
    "-out",
    certFile,
    "-subj",
    "/CN=localhost",
    "-addext",
    `subjectAltName=DNS:localhost,DNS:*.${DOMAIN},IP:127.0.0.1`,
  ],
  { stdio: "ignore" }
);

// ---- Stand-in sign-in provider (OpenID Connect, authorization code with PKCE, RS256 ID tokens). ----
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = {
  ...(await exportJWK(publicKey)),
  kid: "e2e",
  alg: "RS256",
  use: "sig",
};
const codes = new Map();
async function signInProvider(req, res, url) {
  if (url.pathname === "/idp/.well-known/openid-configuration")
    return json(res, {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      jwks_uri: `${ISSUER}/jwks`,
      code_challenge_methods_supported: ["S256"],
      id_token_signing_alg_values_supported: ["RS256"],
    });
  if (url.pathname === "/idp/jwks") return json(res, { keys: [jwk] });
  if (url.pathname === "/idp/authorize") {
    // The person is taken as already signed in at the provider, as the signup email.
    const code = randomBytes(16).toString("hex");
    codes.set(code, {
      nonce: url.searchParams.get("nonce"),
      challenge: url.searchParams.get("code_challenge"),
      client: url.searchParams.get("client_id"),
      redirect: url.searchParams.get("redirect_uri"),
    });
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state") ?? "");
    res.writeHead(302, { location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/idp/token" && req.method === "POST") {
    const form = new URLSearchParams((await readBody(req)).toString());
    const grant = codes.get(form.get("code"));
    codes.delete(form.get("code"));
    const proof = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !grant ||
      proof !== grant.challenge ||
      form.get("redirect_uri") !== grant.redirect ||
      form.get("client_secret") !== CLIENT_SECRET
    )
      return json(res, { error: "invalid_grant" }, 400);
    const idToken = await new SignJWT({
      nonce: grant.nonce,
      email: EMAIL,
      email_verified: true,
      name: "Olive Owner",
    })
      .setProtectedHeader({ alg: "RS256", kid: "e2e" })
      .setIssuer(ISSUER)
      .setAudience(grant.client)
      .setSubject(`owner-${run}`)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    return json(res, {
      id_token: idToken,
      access_token: randomBytes(8).toString("hex"),
      token_type: "Bearer",
    });
  }
  json(res, { error: "not_found" }, 404);
}

// ---- Stand-in Stripe: the API calls this app makes, a payment page, and the signed notice after payment. ----
const stripe = {
  customers: new Map(),
  sessions: new Map(),
  subs: new Map(),
  calls: [],
};
const stripeApi = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://stripe.local");
  const form = new URLSearchParams(
    req.method === "POST" ? (await readBody(req)).toString() : url.search
  );
  stripe.calls.push(`${req.method} ${url.pathname}`);
  if (!/^Bearer sk_test_/.test(req.headers.authorization ?? ""))
    return json(res, { error: { message: "No API key" } }, 401);
  const p = url.pathname.replace(/^\/v1/, "");
  if (p === "/customers" && req.method === "POST") {
    const id = `cus_${randomBytes(6).toString("hex")}`;
    stripe.customers.set(id, {
      id,
      name: form.get("name"),
      email: form.get("email"),
      companyId: form.get("metadata[companyId]"),
    });
    return json(res, { id });
  }
  if (p === "/subscriptions" && req.method === "GET")
    return json(res, {
      data: [...stripe.subs.values()].filter(
        s => s.customer === form.get("customer")
      ),
    });
  if (p.startsWith("/subscriptions/")) {
    const sub = stripe.subs.get(p.split("/")[2]);
    return sub
      ? json(res, sub)
      : json(res, { error: { message: "No such subscription" } }, 404);
  }
  if (p === "/checkout/sessions" && req.method === "GET")
    return json(res, {
      data: [...stripe.sessions.values()]
        .filter(s => s.customer === form.get("customer") && s.status === "open")
        .map(s => ({ id: s.id })),
    });
  if (/^\/checkout\/sessions\/[^/]+\/expire$/.test(p)) {
    const session = stripe.sessions.get(p.split("/")[3]);
    if (session) session.status = "expired";
    return json(res, { id: p.split("/")[3] });
  }
  if (p === "/checkout/sessions" && req.method === "POST") {
    const id = `cs_test_${randomBytes(8).toString("hex")}`;
    stripe.sessions.set(id, {
      id,
      status: "open",
      customer: form.get("customer"),
      companyId: form.get("client_reference_id"),
      price: form.get("line_items[0][price]"),
      quantity: Number(form.get("line_items[0][quantity]")),
      successUrl: form.get("success_url"),
      cancelUrl: form.get("cancel_url"),
      subscriptionCompany: form.get("subscription_data[metadata][companyId]"),
    });
    return json(res, { id, url: `https://localhost:${tlsPort}/pay/${id}` });
  }
  json(res, { error: { message: `unexpected ${req.method} ${p}` } }, 400);
});

/** Sends this app the notice Stripe sends after a payment, signed the way Stripe signs it. */
async function sendPaymentNotice(event, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: appPort,
        path: "/api/billing/stripe/webhook",
        method: "POST",
        headers: {
          host: PLATFORM,
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          "stripe-signature": `t=${t},v1=${v1}`,
        },
      },
      res => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function paymentPage(req, res, url) {
  const session = stripe.sessions.get(url.pathname.split("/")[2]);
  if (!session || session.status !== "open") {
    res.writeHead(404);
    return res.end("This payment page is closed.");
  }
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(
      `<!doctype html><title>Stand-in payment page</title><h1>Stand-in payment page</h1>
<p>${session.quantity} × ${session.price}</p>
<form method="post"><button type="submit">Pay</button></form>`
    );
  }
  session.status = "complete";
  const id = `sub_${randomBytes(6).toString("hex")}`;
  stripe.subs.set(id, {
    id,
    customer: session.customer,
    status: "active",
    cancel_at_period_end: false,
    metadata: { companyId: session.subscriptionCompany },
    items: {
      data: [
        {
          quantity: session.quantity,
          current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
          price: { id: session.price },
        },
      ],
    },
  });
  session.subscription = id;
  session.noticeStatus = await sendPaymentNotice({
    id: `evt_${randomBytes(6).toString("hex")}`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: session.id,
        client_reference_id: session.companyId,
        customer: session.customer,
        subscription: id,
      },
    },
  });
  res.writeHead(303, { location: session.successUrl });
  res.end();
}

// ---- HTTPS in front: "localhost" is the stand-ins; every other name is passed to the app, as a host's proxy does. ----
const front = https.createServer(
  { key: readFileSync(keyFile), cert: readFileSync(certFile) },
  (req, res) => {
    const host = (req.headers.host ?? "").split(":")[0];
    const url = new URL(req.url, `https://${host}`);
    if (host === "localhost" || host === "127.0.0.1") {
      const handler = url.pathname.startsWith("/pay/")
        ? paymentPage
        : signInProvider;
      return void handler(req, res, url).catch(error => {
        console.error(error);
        res.writeHead(500);
        res.end();
      });
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: appPort,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, "x-forwarded-proto": "https" },
      },
      reply => {
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      }
    );
    upstream.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  }
);
await new Promise(r => stripeApi.listen(stripePort, "127.0.0.1", r));
await new Promise(r => front.listen(tlsPort, "127.0.0.1", r));

const root = await mysql.createConnection(base);
await root.query(`CREATE DATABASE \`${controlSchema}\``);
let serverLog = "";
const serverEnv = {
  ...process.env,
  NODE_ENV: "production",
  SHARED_HOSTING: "true",
  LOCAL_MODE: "false",
  PORT: String(appPort),
  DATABASE_URL: "",
  CONTROL_DATABASE_URL: `${base}/${controlSchema}`,
  CONTROL_SECRET_KEY: randomBytes(24).toString("hex"),
  PROVISIONING_DATABASE_URL: base,
  LOCAL_DATA_DIR: path.join(work, "data"),
  TENANTS_CONFIG_FILE: path.join(work, "data", "private", "tenants.json"),
  REGISTRY_RELOAD_SECONDS: "2",
  SIGNUP_ENABLED: "true",
  SIGNUP_ACCESS_CODE: ACCESS_CODE,
  PLATFORM_HOST: PLATFORM,
  PLATFORM_ALIASES: "",
  TENANT_BASE_DOMAIN: DOMAIN,
  OIDC_ISSUER: ISSUER,
  OIDC_CLIENT_ID: "e2e-client",
  OIDC_CLIENT_SECRET: CLIENT_SECRET,
  TERMS_VERSION: "2026-09-21",
  TERMS_URL: `https://${PLATFORM}/legal/terms`,
  PRIVACY_URL: `https://${PLATFORM}/legal/privacy`,
  DPA_URL: `https://${PLATFORM}/legal/dpa`,
  SMTP_URL: "",
  MAIL_FROM: "",
  RESEND_API_KEY: "",
  STRIPE_SECRET_KEY: "sk_test_e2e_standin",
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  STRIPE_API_BASE: `http://127.0.0.1:${stripePort}/v1`,
  STRIPE_PRICE_PRO: "price_e2e_pro",
  STRIPE_PRICE_TEAM: "price_e2e_team",
  STRIPE_AUTOMATIC_TAX: "",
  BOOTSTRAP_COMPANY_ID: "",
  // The server's own calls to the stand-in sign-in provider trust this run's certificate.
  NODE_EXTRA_CA_CERTS: certFile,
};
// The same two steps the live container runs: prepare the control database, then start the server.
try {
  execFileSync(process.execPath, ["dist/hosted-bootstrap.js"], {
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (error) {
  serverLog += `${error.stdout ?? ""}${error.stderr ?? ""}`;
}
const server = spawn(process.execPath, ["dist/index.js"], {
  env: serverEnv,
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", b => (serverLog += b));
server.stderr.on("data", b => (serverLog += b));

let failed = false,
  context,
  page;
const errors = [];
try {
  let up = false;
  for (let n = 0; n < 200 && server.exitCode === null; n++) {
    try {
      // Over this run's HTTPS front, by the platform's own name, as a browser reaches it.
      const status = await new Promise((resolve, reject) => {
        const req = https.request(
          {
            host: "127.0.0.1",
            port: tlsPort,
            path: "/api/health",
            headers: { host: PLATFORM },
            ca: readFileSync(certFile),
            servername: PLATFORM,
          },
          res => {
            res.resume();
            resolve(res.statusCode);
          }
        );
        req.on("error", reject);
        req.end();
      });
      if (status === 200) {
        up = true;
        break;
      }
    } catch {
      /* not listening yet */
    }
    await new Promise(r => setTimeout(r, 150));
  }
  assert.ok(up, "the server did not start in shared-hosting mode");
  const control = await mysql.createConnection(`${base}/${controlSchema}`);
  const company = async () =>
    (await control.query("SELECT * FROM companies WHERE id=?", [slug]))[0][0];

  context = await chromium.launchPersistentContext(path.join(work, "p"), {
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
    headless: true,
    viewport: { width: 1440, height: 1000 },
    // The run's own certificate, and its made-up names pointed at this machine.
    ignoreHTTPSErrors: true,
    // Everything in this run is on this machine, so any outbound proxy is bypassed.
    args: [
      `--host-resolver-rules=MAP *.${DOMAIN} 127.0.0.1:${tlsPort}`,
      "--no-proxy-server",
    ],
  });
  page = context.pages()[0];
  page.setDefaultTimeout(30000);
  page.on("pageerror", e => errors.push(e.message));

  // 1. The front door and the signup form.
  await page.goto(`https://${PLATFORM}/signup`);
  await page.getByLabel("Company name").fill(`E2E Erectors ${run}`);
  await page.getByLabel("Workspace address").fill(slug);
  await page.getByLabel("Your work email").fill(EMAIL);
  await page.getByLabel("Access code").fill("definitely-the-wrong-code");
  await page.locator("#acceptTerms").check();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.getByText("That access code is not valid.").waitFor();
  assert.equal(await company(), undefined);
  ok("signup with a wrong access code is refused and nothing is created");

  await page.getByLabel("Access code").fill(ACCESS_CODE);
  if (!(await page.locator("#acceptTerms").isChecked()))
    await page.locator("#acceptTerms").check();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL(/\/signup\/status/);
  // The status page reloads itself while the workspace is being built.
  await page
    .getByRole("heading", { name: /is ready/ })
    .waitFor({ timeout: 120000 });
  ok(
    "the signup form is accepted and the status page reports the workspace ready"
  );

  const made = await company();
  assert.ok(made, "the company was not recorded");
  assert.equal(made.plan, "trial");
  const trialDays = (new Date(made.trialEndsAt) - Date.now()) / 86400000;
  assert.ok(trialDays > 13 && trialDays < 15, `trial is ${trialDays} days`);
  const [[schema]] = await root.query(
    "SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=?",
    [companySchema]
  );
  assert.ok(schema.n > 50, "the workspace database has no tables");
  const [terms] = await control.query(
    "SELECT COUNT(*) n FROM terms_acceptances WHERE companyId=?",
    [slug]
  );
  assert.ok(
    terms[0].n >= 3,
    "acceptance of the legal documents was not recorded"
  );
  ok(
    `the company is on a 14-day trial with its own database (${schema.n} tables) and its terms acceptances recorded`
  );

  // 2. Nobody is in until they sign in.
  const anonymous = await page.goto(
    `https://${WORKSPACE}/api/trpc/projects.list`
  );
  assert.equal(anonymous.status(), 401);
  ok("the new workspace refuses a visitor who has not signed in");

  // 3. Sign in through the provider. The signup email's first sign-in becomes the administrator.
  await page.goto(`https://${WORKSPACE}/api/auth/login`);
  await page.waitForURL(
    new RegExp(`^https://${WORKSPACE.replace(/\./g, "\\.")}/(?!api/)`)
  );
  const companyDb = await mysql.createConnection(`${base}/${companySchema}`);
  const [people] = await companyDb.query("SELECT email, role FROM users");
  await companyDb.end();
  assert.deepEqual(
    people.map(p => [p.email, p.role]),
    [[EMAIL, "admin"]]
  );
  ok(
    "sign-in through the provider lands in the workspace, and the signup email is its administrator"
  );

  // 4. Billing: on trial, then pay.
  await page.goto(`https://${WORKSPACE}/admin/billing`);
  await page.getByText("Trial").first().waitFor();
  await page.getByRole("heading", { name: "Pro" }).first().waitFor();
  ok("the Billing screen shows the trial and the plans for sale");

  const proCard = page
    .locator("li", {
      has: page.getByRole("heading", { name: "Pro", exact: true }),
    })
    .first();
  await proCard.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(/\/pay\/cs_test_/);
  const session = [...stripe.sessions.values()][0];
  assert.equal(session.companyId, slug);
  assert.equal(session.subscriptionCompany, slug);
  assert.equal(session.price, "price_e2e_pro");
  assert.equal(
    session.successUrl,
    `https://${WORKSPACE}/admin/billing?checkout=success`
  );
  const customer = stripe.customers.get(session.customer);
  assert.equal(customer.companyId, slug);
  assert.equal(customer.email, EMAIL);
  assert.equal((await company()).stripeCustomerId, session.customer);
  assert.equal((await company()).plan, "trial");
  ok(
    "choosing Pro opens a payment page for this company's own billing customer; nothing changes before payment"
  );

  // A notice that is not signed with the shared secret must change nothing.
  const forged = await sendPaymentNotice(
    {
      id: "evt_forged",
      type: "checkout.session.completed",
      data: {
        object: {
          id: session.id,
          subscription: "sub_forged",
          customer: session.customer,
        },
      },
    },
    "whsec_not_the_secret"
  );
  assert.equal(forged, 400);
  assert.equal((await company()).plan, "trial");
  ok(
    "a payment notice with a bad signature is refused and the plan does not change"
  );

  await page.getByRole("button", { name: "Pay" }).click();
  await page.waitForURL(/\/admin\/billing\?checkout=success/);
  assert.equal(session.noticeStatus, 200);
  const paid = await company();
  assert.equal(paid.plan, "pro");
  assert.equal(paid.subscriptionStatus, "active");
  assert.equal(paid.stripeSubscriptionId, session.subscription);
  ok(
    "after payment the signed notice is accepted and the company is on Pro, active"
  );

  await page.reload();
  await page.getByRole("button", { name: "Manage billing" }).waitFor();
  await page.getByText("Pro").first().waitFor();
  // The workspace still works for its administrator on the paid plan.
  const projects = await page.evaluate(
    async () => (await fetch("/api/trpc/projects.list")).status
  );
  assert.equal(projects, 200);
  ok(
    "the Billing screen shows the paid plan and the workspace stays open to its administrator"
  );

  // 5. A second purchase is refused: one subscription per company.
  const again = await page.evaluate(
    async () =>
      (
        await fetch("/api/trpc/billing.checkout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { plan: "pro", interval: "month" } }),
        })
      ).status
  );
  assert.equal(again, 409);
  assert.equal(stripe.sessions.size, 1);
  ok("a second checkout for the same company is refused");

  await control.end();
  if (errors.length)
    throw new Error(`the pages threw script errors: ${errors.join(" | ")}`);
  console.log(`\nsignup-billing: ${steps} checks passed.`);
} catch (e) {
  failed = true;
  console.error(`\nFAILED after ${steps} check(s)`);
  console.error(e);
  console.error("\n--- server log (last lines) ---");
  console.error(serverLog.split("\n").slice(-25).join("\n"));
  console.error("--- stand-in Stripe calls ---\n" + stripe.calls.join("\n"));
  if (evidence)
    await page
      ?.screenshot({
        path: path.join(evidence, "signup-billing-failure.png"),
        fullPage: true,
      })
      .catch(() => {});
} finally {
  await context?.close().catch(() => {});
  const ended = new Promise(r => server.once("exit", r));
  server.kill();
  if (server.exitCode === null) await ended;
  front.close();
  stripeApi.close();
  await root.query(`DROP DATABASE IF EXISTS \`${controlSchema}\``);
  await root.query(`DROP DATABASE IF EXISTS \`${companySchema}\``);
  await root.query("DROP USER IF EXISTS ?@'%'", [companySchema]);
  await root.end();
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
