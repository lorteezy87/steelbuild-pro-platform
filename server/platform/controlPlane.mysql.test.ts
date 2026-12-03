import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import mysql from "mysql2/promise";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "../../drizzle/schema";
import type { TrpcContext } from "../_core/context";
import { accessFor } from "../billing/entitlements";
import { setStripeFetch, type StripeSubscription } from "../billing/stripe";
import {
  closeControlPool,
  controlPool,
  ensureControlSchema,
  getCompanyAccount,
  updateCompanyBilling,
} from "../control/store";
import { closeTenantDatabases, db } from "../db";
import { bootstrapSettings, ensureHostedCompany } from "../hostedBootstrap";
import { databaseNameFor } from "../provisioning";
import { appRouter } from "../routers";
import {
  assistantConfig,
  withCompanyBudget,
} from "../services/assistant/config";
import { claimFirstAdmin } from "../services/firstAdmin";
import {
  configuredTenants,
  requireTenant,
  runWithTenant,
  tenantMiddleware,
} from "../tenancy";
import {
  companyAccount,
  loadTenantRegistry,
  reloadTenants,
  resetTenantRegistryState,
} from "../tenantRegistry";
import { allowSharedAttempt, registerPlatform, resetAttempts } from "./routes";
import {
  setSignupHooks,
  signupSettings,
  signupsIdle,
  sweepSignups,
} from "./signup";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const run = randomBytes(3).toString("hex");
const slug = (name: string) => `t${run}${name}`;
const controlSchema = `sbpctl${run}`;
const PLATFORM = "signup.example.test";
const CODE = "pilot-code-1234";
const WEBHOOK_SECRET = "whsec_integration";

describe.skipIf(!enabled)(
  "control plane, signup, billing and entitlements on MySQL",
  () => {
    const saved = { ...process.env };
    let root: mysql.Connection;
    let server: Server;
    let port: number;
    let dataDir: string;
    /** What "Stripe" currently says about each subscription. */
    const subscriptions = new Map<string, StripeSubscription>();
    const stripeCalls: { method: string; path: string; body: string }[] = [];
    let openCheckouts: string[] = [];

    const call = (
      host: string,
      method: string,
      target: string,
      options: { body?: string | Buffer; headers?: Record<string, string> } = {}
    ) =>
      new Promise<{
        status: number;
        headers: Record<string, unknown>;
        text: string;
      }>((resolve, reject) => {
        const req = httpRequest(
          {
            host: "127.0.0.1",
            port,
            method,
            path: target,
            headers: { host, ...options.headers },
          },
          res => {
            const chunks: Buffer[] = [];
            res.on("data", c => chunks.push(c));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                headers: res.headers,
                text: Buffer.concat(chunks).toString("utf8"),
              })
            );
          }
        );
        req.on("error", reject);
        req.end(options.body);
      });
    const form = (fields: Record<string, string>) => ({
      body: new URLSearchParams(fields).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const signup = (name: string, change: Record<string, string> = {}) => {
      // Every request here comes from one address; the hourly limit is covered by its own test.
      resetAttempts();
      return call(
        PLATFORM,
        "POST",
        "/signup",
        form({
          companyName: `Company ${name}`,
          slug: slug(name),
          email: `owner@${name}.test`,
          acceptTerms: "yes",
          accessCode: CODE,
          ...change,
        })
      );
    };
    const stripeEvent = (
      id: string,
      type: string,
      object: Record<string, unknown>
    ) => {
      const body = Buffer.from(JSON.stringify({ id, type, data: { object } }));
      const t = Math.floor(Date.now() / 1000);
      const v1 = createHmac("sha256", WEBHOOK_SECRET)
        .update(`${t}.`)
        .update(body)
        .digest("hex");
      return call(PLATFORM, "POST", "/api/billing/stripe/webhook", {
        body,
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${t},v1=${v1}`,
        },
      });
    };
    const schemaExists = async (name: string) => {
      const [rows] = await root.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?",
        [name]
      );
      return rows.length > 0;
    };
    const userExists = async (name: string) => {
      const [rows] = await root.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM mysql.user WHERE User=?",
        [name]
      );
      return rows.length > 0;
    };
    const inCompany = <T>(id: string, fn: () => Promise<T>) => {
      const tenant = configuredTenants().find(t => t.id === id);
      if (!tenant) throw new Error(`company ${id} is not being served`);
      return runWithTenant(tenant, fn);
    };
    const caller = async (id: string) =>
      inCompany(id, async () => {
        const [user] = await (await db())
          .select()
          .from(users)
          .where(eq(users.role, "admin"))
          .limit(1);
        return appRouter.createCaller({
          req: {},
          res: {},
          user,
        } as unknown as TrpcContext);
      });

    beforeAll(async () => {
      dataDir = await mkdtemp(path.join(tmpdir(), "sbp-control-"));
      Object.assign(process.env, {
        SHARED_HOSTING: "true",
        NODE_ENV: "test",
        CONTROL_DATABASE_URL: `${admin}/${controlSchema}`,
        CONTROL_SECRET_KEY: randomBytes(24).toString("hex"),
        PROVISIONING_DATABASE_URL: admin,
        LOCAL_DATA_DIR: dataDir,
        TENANTS_CONFIG_FILE: path.join(dataDir, "private", "tenants.json"),
        REGISTRY_RELOAD_SECONDS: "0",
        SIGNUP_ENABLED: "true",
        SIGNUP_ACCESS_CODE: CODE,
        PLATFORM_HOST: PLATFORM,
        TENANT_BASE_DOMAIN: "example.test",
        OIDC_ISSUER: "https://login.example.test",
        OIDC_CLIENT_ID: "client",
        OIDC_CLIENT_SECRET: "provider-secret-value",
        TERMS_VERSION: "2026-09-21",
        TERMS_URL: "https://example.test/terms",
        PRIVACY_URL: "https://example.test/privacy",
        DPA_URL: "https://example.test/dpa",
        STRIPE_SECRET_KEY: "sk_test_integration",
        STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
        STRIPE_PRICE_PRO: "price_pro",
        STRIPE_PRICE_TEAM: "price_team",
      });
      for (const key of [
        "LOCAL_MODE",
        "SMTP_URL",
        "MAIL_FROM",
        "PLAN_OVERRIDES",
        "DATABASE_URL",
        "BOOTSTRAP_COMPANY_ID",
      ])
        delete process.env[key];
      root = await mysql.createConnection(admin);
      await ensureControlSchema();
      resetTenantRegistryState();
      await loadTenantRegistry();
      setStripeFetch(async (input, init) => {
        const url = new URL(String(input));
        const body = typeof init?.body === "string" ? init.body : "";
        stripeCalls.push({
          method: init?.method ?? "GET",
          path: url.pathname,
          body,
        });
        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), {
            status,
            headers: { "content-type": "application/json" },
          });
        if (url.pathname.startsWith("/v1/subscriptions/")) {
          const found = subscriptions.get(url.pathname.split("/").pop()!);
          return found
            ? json(found)
            : json({ error: { message: "No such subscription" } }, 404);
        }
        if (url.pathname === "/v1/customers") return json({ id: "cus_new" });
        // The checkout guard lists the customer's subscriptions and open checkout pages first.
        if (url.pathname === "/v1/subscriptions" && init?.method === "GET")
          return json({
            data: [...subscriptions.values()].filter(
              sub => sub.customer === url.searchParams.get("customer")
            ),
          });
        if (url.pathname === "/v1/checkout/sessions" && init?.method === "GET")
          return json({ data: openCheckouts.map(id => ({ id })) });
        if (/^\/v1\/checkout\/sessions\/[^/]+\/expire$/.test(url.pathname)) {
          const id = url.pathname.split("/")[4];
          openCheckouts = openCheckouts.filter(open => open !== id);
          return json({ id });
        }
        if (url.pathname === "/v1/checkout/sessions")
          return json({ id: "cs_1", url: "https://checkout.stripe.test/cs_1" });
        if (url.pathname === "/v1/billing_portal/sessions")
          return json({ url: "https://billing.stripe.test/p_1" });
        return json({ error: { message: "unexpected" } }, 400);
      });
      const app = express();
      registerPlatform(app);
      app.use(tenantMiddleware);
      app.get(
        "/whoami",
        (_req, res) => void res.json({ company: requireTenant().id })
      );
      server = createServer(app);
      await new Promise<void>(resolve =>
        server.listen(0, "127.0.0.1", resolve)
      );
      port = (server.address() as { port: number }).port;
    }, 60_000);

    afterAll(async () => {
      setStripeFetch();
      setSignupHooks();
      resetTenantRegistryState();
      await new Promise<void>(resolve =>
        server ? server.close(() => resolve()) : resolve()
      );
      await closeTenantDatabases().catch(() => undefined);
      await closeControlPool();
      if (root) {
        const [schemas] = await root.query<mysql.RowDataPacket[]>(
          "SELECT SCHEMA_NAME name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE ?",
          [`sbpt${run}%`]
        );
        for (const row of schemas) {
          await root.query(`DROP DATABASE IF EXISTS \`${row.name}\``);
          await root.query("DROP USER IF EXISTS ?@'%'", [row.name]);
        }
        await root.query(`DROP DATABASE IF EXISTS \`${controlSchema}\``);
        await root.end();
      }
      await rm(dataDir, { recursive: true, force: true });
      process.env = { ...saved };
    }, 60_000);

    it("counts signup attempts in the control database, so the limit holds across app processes", async () => {
      resetAttempts();
      const hour = 3_600_000;
      const t = Math.floor(Date.now() / hour) * hour + 1000;
      // Three attempts from one address are allowed, whichever process counts them; the fourth is not.
      for (let i = 0; i < 3; i++)
        expect(await allowSharedAttempt("ip:203.0.113.7", 3, t + i)).toBe(true);
      expect(await allowSharedAttempt("ip:203.0.113.7", 3, t + 10)).toBe(false);
      // The count is in the database, not in this process: direct counting continues from it.
      const [rows] = await controlPool().query<
        import("mysql2/promise").RowDataPacket[]
      >("SELECT bucket, hits FROM rate_windows");
      expect(rows.some(r => Number(r.hits) === 4)).toBe(true);
      // Only a hash is stored, never the address.
      expect(JSON.stringify(rows)).not.toContain("203.0.113.7");
      expect(rows.every(r => /^[0-9a-f]{64}$/.test(String(r.bucket)))).toBe(
        true
      );
      // Another address is unaffected, and the next clock hour starts over.
      expect(await allowSharedAttempt("ip:203.0.113.8", 3, t + 10)).toBe(true);
      expect(await allowSharedAttempt("ip:203.0.113.7", 3, t + hour)).toBe(
        true
      );
      resetAttempts();
    });

    it("starts with no companies and shows the signup form on the platform host only", async () => {
      expect(configuredTenants()).toEqual([]);
      const page = await call(PLATFORM, "GET", "/signup");
      expect(page.status).toBe(200);
      expect(page.text).toContain("Create your workspace");
      expect(String(page.headers["content-security-policy"])).toContain(
        "default-src 'none'"
      );
      expect(
        (await call("unknown.example.test", "GET", "/signup")).status
      ).toBe(421);
      expect((await call(PLATFORM, "GET", "/whoami")).status).toBe(404);
      const terms = await call(PLATFORM, "GET", "/legal/terms");
      expect(terms.status).toBe(200);
      expect(terms.text).toContain("Terms of Service");
      expect((await call(PLATFORM, "GET", "/legal/other")).status).toBe(404);
    });

    it("turns a signup into a working, isolated company with no restart", async () => {
      const id = slug("alpha");
      const response = await signup("alpha");
      expect(response.status).toBe(303);
      const status = String(response.headers.location);
      expect(status).toMatch(/^\/signup\/status\?token=/);
      await signupsIdle();
      const ready = await call(PLATFORM, "GET", status);
      expect(ready.text).toContain("is ready");
      expect(ready.text).toContain(`https://${id}.example.test/`);

      // Served on its own hostname by the process that was already running.
      const who = await call(`${id}.example.test`, "GET", "/whoami");
      expect(JSON.parse(who.text)).toEqual({ company: id });

      const account = await getCompanyAccount(id);
      expect(account).toMatchObject({
        plan: "trial",
        subscriptionStatus: "trialing",
        status: "active",
        billingEmail: "owner@alpha.test",
      });
      const days = (account!.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThan(14.1);
      expect(companyAccount(id)?.plan).toBe("trial");

      // Its own schema and an account that can reach nothing else.
      const tenant = configuredTenants().find(t => t.id === id)!;
      expect(tenant.env.BOOTSTRAP_ADMIN_EMAIL).toBe("owner@alpha.test");
      const own = await mysql.createConnection(tenant.databaseUrl);
      try {
        const [grants] = await own.query<mysql.RowDataPacket[]>(
          "SHOW GRANTS FOR CURRENT_USER()"
        );
        const lines = grants.map(row => String(Object.values(row)[0]));
        expect(
          lines.some(line => line.includes(`\`${databaseNameFor(id)}\`.*`))
        ).toBe(true);
        expect(
          lines.some(
            line => / ON \*\.\* /.test(line) && !/^GRANT USAGE/.test(line)
          )
        ).toBe(false);
        await expect(
          own.query(`SELECT 1 FROM \`${controlSchema}\`.companies`)
        ).rejects.toThrow();
        await own.query("SELECT id FROM users LIMIT 0");
      } finally {
        await own.end();
      }

      // Secrets are sealed in the control database, and acceptance is on record.
      const [rows] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT sealedConfig FROM companies WHERE id=?",
        [id]
      );
      const password = decodeURIComponent(new URL(tenant.databaseUrl).password);
      expect(rows[0].sealedConfig).not.toContain(password);
      expect(rows[0].sealedConfig).not.toContain("provider-secret-value");
      const [terms] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT document, version, email, acceptedAt FROM terms_acceptances WHERE companyId=? ORDER BY document",
        [id]
      );
      expect(terms.map(row => [row.document, row.version, row.email])).toEqual([
        ["dpa", "2026-09-21", "owner@alpha.test"],
        ["privacy", "2026-09-21", "owner@alpha.test"],
        ["terms", "2026-09-21", "owner@alpha.test"],
      ]);
      expect(
        Math.abs(new Date(terms[0].acceptedAt).getTime() - Date.now())
      ).toBeLessThan(120_000);

      // Times read back as the instant they were written, whatever the database server's time zone.
      const [times] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT createdAt FROM companies WHERE id=?",
        [id]
      );
      expect(
        Math.abs(new Date(times[0].createdAt).getTime() - Date.now())
      ).toBeLessThan(120_000);

      // Only the signup's own verified address becomes the first administrator.
      await inCompany(id, async () => {
        expect(
          await claimFirstAdmin({
            openId: "oidc:stranger",
            name: "S",
            verifiedEmail: "someone@else.test",
          })
        ).toBe(false);
        expect(
          await claimFirstAdmin({
            openId: "oidc:owner",
            name: "Owner",
            verifiedEmail: "owner@alpha.test",
          })
        ).toBe(true);
      });
    }, 120_000);

    it("refuses bad requests before anything is created", async () => {
      expect(
        (await signup("beta", { accessCode: "wrong-code-0000" })).status
      ).toBe(400);
      expect((await signup("beta", { acceptTerms: "" })).status).toBe(400);
      expect((await signup("beta", { slug: "admin" })).status).toBe(400);
      const taken = await signup("alpha");
      expect(taken.status).toBe(409);
      expect(taken.text).toContain("already taken");
      // A different spelling that would share the same schema name is taken too.
      const alias = slug("alpha").replace(/^(.{3})/, "$1-");
      expect((await signup("alpha", { slug: alias })).status).toBe(409);
      const elsewhere = await call(PLATFORM, "POST", "/signup", {
        ...form({
          companyName: "X",
          slug: slug("beta"),
          email: "a@b.test",
          acceptTerms: "yes",
          accessCode: CODE,
        }),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: "https://evil.example",
        },
      });
      expect(elsewhere.status).toBe(403);
      // Browsers may send Origin: null on a same-site form; Sec-Fetch-Site settles it either way.
      const post = (headers: Record<string, string>) =>
        call(PLATFORM, "POST", "/signup", {
          ...form({
            companyName: "X",
            slug: "admin",
            email: "a@b.test",
            acceptTerms: "yes",
            accessCode: CODE,
          }),
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            ...headers,
          },
        });
      expect(
        (await post({ origin: "null", "sec-fetch-site": "same-origin" })).status
      ).toBe(400);
      expect(
        (await post({ origin: "null", "sec-fetch-site": "cross-site" })).status
      ).toBe(403);
      expect(
        (
          await post({
            origin: `https://${PLATFORM}`,
            "sec-fetch-site": "same-site",
          })
        ).status
      ).toBe(403);
      expect((await post({ origin: "null" })).status).toBe(403);
      expect(await schemaExists(databaseNameFor(slug("beta")))).toBe(false);
    }, 60_000);

    it("removes everything a failed signup created and frees the name", async () => {
      const id = slug("gamma");
      setSignupHooks({
        migrate: async () => {
          throw new Error("migration failed for the test");
        },
      });
      const failed = await signup("gamma");
      await signupsIdle();
      setSignupHooks();
      const page = await call(PLATFORM, "GET", String(failed.headers.location));
      expect(page.text).toContain("was not created");
      expect(page.text).not.toContain("migration failed for the test");
      expect(await schemaExists(databaseNameFor(id))).toBe(false);
      expect(await userExists(databaseNameFor(id))).toBe(false);
      expect(await getCompanyAccount(id)).toBeNull();
      expect(configuredTenants().some(t => t.id === id)).toBe(false);

      const retry = await signup("gamma");
      await signupsIdle();
      expect(
        (await call(PLATFORM, "GET", String(retry.headers.location))).text
      ).toContain("is ready");
    }, 120_000);

    it("never adopts or drops a schema it did not create", async () => {
      const id = slug("delta");
      const name = databaseNameFor(id);
      await root.query(`CREATE DATABASE \`${name}\``);
      await root.query(`CREATE TABLE \`${name}\`.keep_me (id INT PRIMARY KEY)`);
      const response = await signup("delta");
      await signupsIdle();
      expect(
        (await call(PLATFORM, "GET", String(response.headers.location))).text
      ).toContain("was not created");
      const [rows] = await root.query<mysql.RowDataPacket[]>(
        "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME='keep_me'",
        [name]
      );
      expect(rows.length).toBe(1);
      expect(await userExists(name)).toBe(false);
      expect(await getCompanyAccount(id)).toBeNull();
    }, 60_000);

    it("closes out signups left unfinished by a stopped server", async () => {
      const settings = signupSettings();
      if (!settings.ok) throw new Error(settings.reason);
      const orphan = slug("omega");
      const name = databaseNameFor(orphan);
      await root.query(`CREATE DATABASE \`${name}\``);
      await root.query("CREATE USER ?@'%' IDENTIFIED BY 'x'", [name]);
      const insert = (
        company: string,
        status: string,
        step: string,
        age: string,
        token: string
      ) =>
        controlPool().query(
          `INSERT INTO signups (tokenHash, companyId, companyName, email, status, step, createdAt, updatedAt)
         VALUES (?,?,?,?,?,?, NOW() - INTERVAL ${age}, NOW() - INTERVAL ${age})`,
          [token.padEnd(64, "0"), company, "Stuck", "a@b.test", status, step]
        );
      await insert(
        orphan,
        "provisioning",
        "database_created",
        "20 MINUTE",
        `a${run}`
      );
      await insert(
        slug("unsure"),
        "provisioning",
        "creating_database",
        "20 MINUTE",
        `b${run}`
      );
      await insert(
        slug("old"),
        "pending_verification",
        "received",
        "25 HOUR",
        `c${run}`
      );
      await insert(
        slug("fresh"),
        "provisioning",
        "database_created",
        "1 MINUTE",
        `d${run}`
      );
      await sweepSignups(settings.settings);
      const [rows] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT companyId, status, step FROM signups WHERE companyName='Stuck' ORDER BY id"
      );
      expect(rows.map(r => [r.companyId, r.status, r.step])).toEqual([
        [orphan, "failed", "cleaned_up"],
        [slug("unsure"), "failed", "cleanup_needed"],
        [slug("old"), "expired", "received"],
        [slug("fresh"), "provisioning", "database_created"],
      ]);
      expect(await schemaExists(name)).toBe(false);
      expect(await userExists(name)).toBe(false);
      await controlPool().query(
        "DELETE FROM signups WHERE companyName='Stuck'"
      );
    }, 60_000);

    it("applies Stripe events idempotently and in any order", async () => {
      const id = slug("alpha");
      const subscription = (
        change: Partial<StripeSubscription> = {}
      ): StripeSubscription => ({
        id: "sub_alpha",
        customer: "cus_alpha",
        status: "active",
        cancel_at_period_end: false,
        metadata: { companyId: id },
        items: {
          data: [
            {
              quantity: 3,
              current_period_end: 1_900_000_000,
              price: { id: "price_team" },
            },
          ],
        },
        ...change,
      });
      subscriptions.set("sub_alpha", subscription());

      expect(
        (
          await call(PLATFORM, "POST", "/api/billing/stripe/webhook", {
            body: "{}",
            headers: { "stripe-signature": "t=1,v1=00" },
          })
        ).status
      ).toBe(400);

      // Upgrade: checkout completes.
      const first = await stripeEvent(
        `evt_${run}_1`,
        "checkout.session.completed",
        {
          subscription: "sub_alpha",
          customer: "cus_alpha",
          client_reference_id: id,
        }
      );
      expect(first.status).toBe(200);
      expect(await getCompanyAccount(id)).toMatchObject({
        plan: "team",
        seats: 3,
        subscriptionStatus: "active",
        stripeCustomerId: "cus_alpha",
        stripeSubscriptionId: "sub_alpha",
        currentPeriodEnd: new Date(1_900_000_000_000),
      });
      // The running server already sees the new plan.
      expect(companyAccount(id)?.plan).toBe("team");

      // Redelivery of the same event does no work.
      const before = stripeCalls.length;
      const again = await stripeEvent(
        `evt_${run}_1`,
        "checkout.session.completed",
        { subscription: "sub_alpha" }
      );
      expect(JSON.parse(again.text)).toEqual({
        received: true,
        duplicate: true,
      });
      expect(stripeCalls.length).toBe(before);

      // An old event arriving late cannot roll the company back: current state comes from Stripe.
      subscriptions.set(
        "sub_alpha",
        subscription({
          items: { data: [{ quantity: 5, price: { id: "price_team" } }] },
        })
      );
      await stripeEvent(`evt_${run}_2`, "customer.subscription.updated", {
        id: "sub_alpha",
        status: "incomplete",
        quantity: 1,
      });
      expect(await getCompanyAccount(id)).toMatchObject({
        seats: 5,
        subscriptionStatus: "active",
      });

      // Downgrade to Pro.
      subscriptions.set(
        "sub_alpha",
        subscription({
          items: { data: [{ quantity: 1, price: { id: "price_pro" } }] },
        })
      );
      await stripeEvent(`evt_${run}_3`, "customer.subscription.updated", {
        id: "sub_alpha",
      });
      expect(await getCompanyAccount(id)).toMatchObject({
        plan: "pro",
        seats: 1,
      });

      // Failed payment: Stripe is still retrying, so access continues.
      subscriptions.set("sub_alpha", subscription({ status: "past_due" }));
      await stripeEvent(`evt_${run}_4`, "invoice.payment_failed", {
        parent: { subscription_details: { subscription: "sub_alpha" } },
      });
      expect(accessFor((await getCompanyAccount(id))!)).toBe("full");
      expect((await getCompanyAccount(id))!.subscriptionStatus).toBe(
        "past_due"
      );

      // Cancel.
      subscriptions.set("sub_alpha", subscription({ status: "canceled" }));
      await stripeEvent(`evt_${run}_5`, "customer.subscription.deleted", {
        id: "sub_alpha",
      });
      expect(accessFor((await getCompanyAccount(id))!)).toBe("read_only");
      expect(accessFor(companyAccount(id)!)).toBe("read_only");

      // A failure is recorded and the same event succeeds when Stripe delivers it again.
      subscriptions.delete("sub_alpha");
      expect(
        (
          await stripeEvent(`evt_${run}_6`, "customer.subscription.updated", {
            id: "sub_alpha",
          })
        ).status
      ).toBe(500);
      subscriptions.set("sub_alpha", subscription({ status: "active" }));
      expect(
        (
          await stripeEvent(`evt_${run}_6`, "customer.subscription.updated", {
            id: "sub_alpha",
          })
        ).status
      ).toBe(200);
      expect(await getCompanyAccount(id)).toMatchObject({
        plan: "team",
        subscriptionStatus: "active",
        seats: 3,
      });

      // Events for unknown subscriptions and unhandled types are acknowledged and change nothing.
      subscriptions.set("sub_other", {
        id: "sub_other",
        customer: "cus_other",
        status: "active",
      });
      expect(
        (
          await stripeEvent(`evt_${run}_7`, "customer.subscription.updated", {
            id: "sub_other",
          })
        ).status
      ).toBe(200);
      expect(
        (await stripeEvent(`evt_${run}_8`, "charge.refunded", { id: "ch_1" }))
          .status
      ).toBe(200);
    }, 60_000);

    it("enforces seats, modules and lapsed subscriptions in the API", async () => {
      const id = slug("alpha");
      const set = async (
        change: Parameters<typeof updateCompanyBilling>[1]
      ) => {
        await updateCompanyBilling(id, change);
        await reloadTenants();
      };
      const person = (name: string, accessType = "full") => ({
        name,
        email: `${name}@alpha.test`,
        accessType,
      });
      let api = await caller(id);

      // Team, 3 seats: the administrator plus two more.
      await set({ plan: "team", seats: 3, subscriptionStatus: "active" });
      await inCompany(id, () => api.admin.users.create(person("two")));
      const three = await inCompany(id, () =>
        api.admin.users.create(person("three"))
      );
      await expect(
        inCompany(id, () => api.admin.users.create(person("four")))
      ).rejects.toThrow(/All 3 sign-in seats/);
      // A crew lead signs in on a field sign-in, which is not billed, so there is room for one.
      const lead = await inCompany(id, () =>
        api.admin.users.create(person("lead", "team_member"))
      );
      // Moving them into the office, or making them an administrator, needs an office seat.
      await expect(
        inCompany(id, () =>
          api.admin.users.update({ id: lead.id, accessType: "full" })
        )
      ).rejects.toThrow(/All 3 sign-in seats/);
      await expect(
        inCompany(id, () =>
          api.admin.users.update({ id: lead.id, isAdmin: true })
        )
      ).rejects.toThrow(/All 3 sign-in seats/);
      // Crew kept for time records do not use a seat.
      const crew = await inCompany(id, () =>
        api.admin.users.create(person("crew", "passive"))
      );
      await expect(
        inCompany(id, () =>
          api.admin.users.update({ id: crew.id, accessType: "full" })
        )
      ).rejects.toThrow(/seats/);
      // Freeing a seat makes room; editing an existing seat holder is never blocked.
      await inCompany(id, () =>
        api.admin.users.update({ id: three.id, isActive: false })
      );
      await inCompany(id, () =>
        api.admin.users.update({ id: crew.id, accessType: "full" })
      );
      await inCompany(id, () =>
        api.admin.users.update({ id: crew.id, name: "Crew Renamed" })
      );

      const status = await inCompany(id, () => api.billing.status());
      expect(status).toMatchObject({
        managed: true,
        plan: "team",
        access: "full",
        seats: { used: 3, limit: 3 },
        fieldSeats: { used: 1, limit: 30, perSeat: 10 },
      });
      expect(status.managed && status.terms.length).toBe(3);

      // Modules follow the plan.
      await expect(
        inCompany(id, () => api.integration.tokens())
      ).rejects.toThrow(/not included in the Team plan/);
      await set({ plan: "enterprise" });
      await inCompany(id, () => api.integration.tokens());

      // The assistant's monthly stop is the company's plan allowance.
      await inCompany(id, async () => {
        expect(withCompanyBudget(assistantConfig()).monthlyBudgetUsd).toBe(200);
      });
      await set({ plan: "team" });
      await inCompany(id, async () => {
        expect(withCompanyBudget(assistantConfig())).toMatchObject({
          monthlyBudgetUsd: 50,
          budgetFromPlan: true,
        });
      });

      // Lapsed: reading and billing work, changes do not.
      await set({ subscriptionStatus: "canceled" });
      api = await caller(id);
      await expect(
        inCompany(id, () =>
          api.admin.users.update({ id: crew.id, name: "Nope" })
        )
      ).rejects.toThrow(/subscription is not active/);
      await inCompany(id, () => api.admin.users.list());
      expect((await inCompany(id, () => api.billing.access())).managed).toBe(
        true
      );

      // Stripe, not the stored state, decides whether a subscription exists: while Stripe still
      // has one charging, a second checkout is refused even though the company shows as lapsed.
      await expect(
        inCompany(id, () => api.billing.checkout({ plan: "team", seats: 4 }))
      ).rejects.toThrow(/already has a subscription/);
      subscriptions.set("sub_alpha", {
        ...subscriptions.get("sub_alpha")!,
        status: "canceled",
      });

      // Checkout from the lapsed state, never for fewer seats than are in use.
      await expect(
        inCompany(id, () => api.billing.checkout({ plan: "pro" }))
      ).rejects.toThrow(/3 people hold office seats/);
      await expect(
        inCompany(id, () => api.billing.checkout({ plan: "trial" }))
      ).rejects.toThrow(/not available/);
      stripeCalls.length = 0;
      const checkout = await inCompany(id, () =>
        api.billing.checkout({ plan: "team", seats: 4 })
      );
      expect(checkout.url).toBe("https://checkout.stripe.test/cs_1");
      const session = stripeCalls.find(
        c => c.path === "/v1/checkout/sessions" && c.method === "POST"
      )!;
      const sent = new URLSearchParams(session.body);
      expect(sent.get("line_items[0][price]")).toBe("price_team");
      expect(sent.get("line_items[0][quantity]")).toBe("4");
      expect(sent.get("client_reference_id")).toBe(id);
      expect(sent.get("success_url")).toBe(
        `https://${id}.example.test/admin/billing?checkout=success`
      );
      // Seat minimums and yearly billing.
      await expect(
        inCompany(id, () => api.billing.checkout({ plan: "team", seats: 2 }))
      ).rejects.toThrow(/starts at 3 seats/);
      await expect(
        inCompany(id, () =>
          api.billing.checkout({ plan: "team", seats: 4, interval: "year" })
        )
      ).rejects.toThrow(/not available/);
      process.env.STRIPE_PRICE_TEAM_ANNUAL = "price_team_year";
      stripeCalls.length = 0;
      // A checkout page left open in another tab is closed, so only the new one can be paid.
      openCheckouts = ["cs_old"];
      await inCompany(id, () =>
        api.billing.checkout({ plan: "team", seats: 4, interval: "year" })
      );
      expect(openCheckouts).toEqual([]);
      expect(
        stripeCalls.some(c => c.path === "/v1/checkout/sessions/cs_old/expire")
      ).toBe(true);
      expect(
        new URLSearchParams(
          stripeCalls.find(
            c => c.path === "/v1/checkout/sessions" && c.method === "POST"
          )!.body
        ).get("line_items[0][price]")
      ).toBe("price_team_year");
      const offered = await inCompany(id, () => api.billing.status());
      expect(
        offered.managed && offered.plans.find(p => p.key === "team")
      ).toMatchObject({
        minSeats: 3,
        intervals: ["month", "year"],
      });
      const portal = await inCompany(id, () => api.billing.portal());
      expect(portal.url).toBe("https://billing.stripe.test/p_1");

      // An active subscription must be changed in the portal, not bought twice.
      await set({ subscriptionStatus: "active" });
      await expect(
        inCompany(id, () => api.billing.checkout({ plan: "team", seats: 4 }))
      ).rejects.toThrow(/already has a subscription/);

      // Suspended by the operator: nothing but billing answers.
      await set({ status: "suspended" });
      await expect(inCompany(id, () => api.admin.users.list())).rejects.toThrow(
        /suspended/
      );
      await inCompany(id, () => api.billing.status());
      await set({ status: "active" });
    }, 120_000);

    it("keeps serving the last good registry when a company's settings go bad", async () => {
      const id = slug("alpha");
      const good = configuredTenants().find(t => t.id === id)!.databaseUrl;
      const { seal } = await import("../control/crypto");
      const { readCompanyConfig } = await import("../control/store");
      const current = (await readCompanyConfig(id))!;
      const broken = new URL(good);
      broken.password = "not-the-password";
      await controlPool().query(
        "UPDATE companies SET sealedConfig=? WHERE id=?",
        [seal({ ...current.config, databaseUrl: broken.toString() }), id]
      );
      const result = await reloadTenants();
      expect(result.rejected).toEqual([id]);
      expect(configuredTenants().find(t => t.id === id)!.databaseUrl).toBe(
        good
      );
      await controlPool().query(
        "UPDATE companies SET sealedConfig=? WHERE id=?",
        [seal(current.config), id]
      );
      expect((await reloadTenants()).rejected).toEqual([]);

      // Removing a company stops serving it on the next pass.
      const gamma = slug("gamma");
      await updateCompanyBilling(gamma, { status: "deleted" });
      expect((await reloadTenants()).removed).toEqual([gamma]);
      expect(
        (await call(`${gamma}.example.test`, "GET", "/whoami")).status
      ).toBe(421);
    }, 60_000);

    it("moves a registry-file company into the control database as operator-owned", async () => {
      const id = slug("legacy");
      const name = databaseNameFor(id);
      await root.query(`CREATE DATABASE \`${name}\``);
      await root.query("CREATE USER ?@'%' IDENTIFIED BY 'legacy-password'", [
        name,
      ]);
      await root.query(`GRANT ALL PRIVILEGES ON \`${name}\`.* TO ?@'%'`, [
        name,
      ]);
      const file = process.env.TENANTS_CONFIG_FILE!;
      const { mkdir } = await import("node:fs/promises");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify([
          {
            id,
            hosts: [`${id}.example.test`],
            databaseUrl: `mysql://${name}:legacy-password@127.0.0.1:33079/${name}`,
            storageRoot: path.join(dataDir, "companies", id),
            env: {
              APP_ID: `steelbuild-${id}`,
              SESSION_SECRET: randomBytes(32).toString("hex"),
            },
          },
        ])
      );
      const first = await ensureHostedCompany(bootstrapSettings());
      expect(first.companies.map(c => c.id)).toContain(id);
      expect(await getCompanyAccount(id)).toMatchObject({
        plan: "internal",
        status: "active",
      });
      // Running it again changes nothing.
      const second = await ensureHostedCompany(bootstrapSettings());
      expect(second.companies.filter(c => c.id === id).length).toBe(1);
      expect(accessFor((await getCompanyAccount(id))!)).toBe("full");
    }, 60_000);
  }
);
