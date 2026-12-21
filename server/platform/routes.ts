import { registerConnectCallbacks } from "../services/connect/callback";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type Express, type Request, type Response } from "express";
import { registerStripeWebhook } from "../billing/webhook";
import { registerResendWebhook } from "../services/emailSuppression";
import { registerProcoreCallback } from "../services/procore/callback";
import { controlEnabled, countAttempt } from "../control/store";
import { configuredTenants, sharedHosting } from "../tenancy";
import { platformHosts, registerFrontDoor } from "./frontDoor";
import {
  isLegalDocument,
  LEGAL_DOCUMENTS,
  legalHtml,
  type LegalDocument,
} from "./legal";
import {
  checkEmailPage,
  closedPage,
  legalPage,
  notFoundPage,
  signupForm,
  statusPage,
} from "./pages";
import {
  platformHost,
  signupSettings,
  signupStatus,
  startSignup,
  validateSignupInput,
  verifySignup,
} from "./signup";

/**
 * The platform host (PLATFORM_HOST) is the one hostname that belongs to the service, not to a
 * company: signup and the Stripe webhook live there. It is matched on the exact Host header before
 * company routing, and it never reaches any company's data.
 */
const hostOf = (req: Request) =>
  (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();

/**
 * Address for rate limits and the acceptance record. Behind the hosting provider's proxy
 * (PLATFORM_TRUST_PROXY=true) the address comes from the proxy's own header:
 *  1. X-Real-IP, which Railway's edge sets to the connecting client and overwrites on every request
 *     (a caller's copy is replaced), and which still names the visitor behind Cloudflare's proxy;
 *  2. otherwise the last X-Forwarded-For entry, the one the nearest proxy wrote. Earlier entries are
 *     whatever the caller claimed and are ignored.
 * Without the setting every request comes from the proxy's address, so per-address limits are shared.
 */
const IP = /^[0-9a-f:.]{3,45}$/i;
export function clientAddress(req: Request) {
  if (process.env.PLATFORM_TRUST_PROXY === "true") {
    const real = req.headers["x-real-ip"];
    const value = (Array.isArray(real) ? real[0] : real)?.trim();
    if (value && IP.test(value)) return value;
    const forwarded = String(req.headers["x-forwarded-for"] ?? "")
      .split(",")
      .map(part => part.trim())
      .filter(Boolean);
    const last = forwarded.at(-1);
    if (last && IP.test(last)) return last;
  }
  return req.socket.remoteAddress ?? null;
}

/** Fixed window, in memory. Used directly only when there is no control database; see allowSharedAttempt. */
const windows = new Map<string, { start: number; count: number }>();
export function allowAttempt(key: string, limit: number, now = Date.now()) {
  const HOUR = 3_600_000;
  if (windows.size > 5000)
    for (const [k, w] of windows) if (now - w.start > HOUR) windows.delete(k);
  const current = windows.get(key);
  if (!current || now - current.start > HOUR) {
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  current.count++;
  return current.count <= limit;
}
let attemptEpoch = "";
/** Tests only: forget every count, here and (by changing the bucket names) in the control database. */
export const resetAttempts = () => {
  windows.clear();
  attemptEpoch = randomBytes(8).toString("hex");
};

const HOUR_MS = 3_600_000;
/**
 * The same hourly limit, counted in the control database so it holds across every app process. A
 * limit kept in one process's memory is multiplied by the number of processes behind the balancer.
 * Without a control database, or if it cannot be reached, the in-memory count is used: a brief
 * database fault must not shut signups, and each process still limits what reaches it.
 */
export async function allowSharedAttempt(
  key: string,
  limit: number,
  now = Date.now()
): Promise<boolean> {
  if (!controlEnabled()) return allowAttempt(key, limit, now);
  try {
    // Addresses are personal data; only a hash of the key is stored.
    const bucket = createHash("sha256")
      .update(`${attemptEpoch}\n${key}`)
      .digest("hex");
    return (await countAttempt(bucket, HOUR_MS, now)) <= limit;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "attempt_count_failed",
        message: (error instanceof Error ? error.message : String(error)).slice(
          0,
          200
        ),
      })
    );
    return allowAttempt(key, limit, now);
  }
}

const html = (res: Response, status: number, body: string) =>
  res
    .status(status)
    .set({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
    })
    .send(body);

const token = (req: Request) => {
  const value = req.query.token;
  return typeof value === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(value)
    ? value
    : null;
};

/**
 * Fonts and the icon for the front page. In the built server they sit in dist/public/site (Vite copies
 * client/public); from source they are read where they live.
 */
export function siteDirectory() {
  const here = import.meta.dirname;
  return (
    [
      path.resolve(here, "public", "site"),
      path.resolve(here, "../../client/public/site"),
      path.resolve(here, "../../dist/public/site"),
    ].find(dir => fs.existsSync(dir)) ?? null
  );
}

export function createPlatformRouter() {
  const router = express.Router();
  router.get("/api/health", (_req, res) => void res.json({ status: "ok" }));
  if (controlEnabled()) registerStripeWebhook(router as unknown as Express);
  if (controlEnabled()) registerResendWebhook(router as unknown as Express);
  registerProcoreCallback(router as unknown as Express);
  registerConnectCallbacks(router as unknown as Express);
  registerFrontDoor(router, html);
  const site = siteDirectory();
  if (site) {
    // The landing bundle's script and style carry a content hash in their names: cache them for good.
    router.use(
      "/site/landing/assets",
      express.static(path.join(site, "landing", "assets"), {
        index: false,
        immutable: true,
        maxAge: "365d",
        fallthrough: false,
      })
    );
    router.use(
      "/site",
      express.static(site, { index: false, maxAge: "7d", dotfiles: "ignore" })
    );
  }

  router.get("/signup", (_req, res) => {
    const config = signupSettings();
    html(res, 200, config.ok ? signupForm(config.settings) : closedPage());
  });

  router.post(
    "/signup",
    express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 20 }),
    async (req, res) => {
      const config = signupSettings();
      if (!config.ok) return void html(res, 403, closedPage());
      const settings = config.settings;
      // A form on another site must not be able to submit this one on a visitor's behalf.
      // Browsers state where a request came from in Sec-Fetch-Site, which a page cannot forge.
      // Origin is the fallback for older browsers; some send "null" for it on a same-site form,
      // so it is only trusted when it names this host exactly.
      const site = req.headers["sec-fetch-site"];
      const origin = req.headers.origin;
      const sameSite =
        site === "same-origin" ||
        (site === undefined &&
          (origin === undefined ||
            platformHosts().some(h => origin === `https://${h}`)));
      if (!sameSite)
        return void html(
          res,
          403,
          signupForm(
            settings,
            {},
            {
              form: "This form has to be submitted from this page. Reload the page and try again.",
            }
          )
        );
      const raw = (req.body ?? {}) as Record<string, unknown>;
      const { input, errors } = validateSignupInput(raw, settings);
      const address = clientAddress(req);
      if (
        !(await allowSharedAttempt(`ip:${address ?? "unknown"}`, 10)) ||
        !(await allowSharedAttempt("all", 120))
      )
        return void html(
          res,
          429,
          signupForm(settings, input, {
            form: "Too many attempts. Wait an hour and try again.",
          })
        );
      if (Object.keys(errors).length)
        return void html(res, 400, signupForm(settings, input, errors));
      const started = await startSignup(settings, input, {
        ip: address,
        userAgent: req.headers["user-agent"]?.slice(0, 400) ?? null,
      });
      if (!started.ok)
        return void html(res, 409, signupForm(settings, input, started.errors));
      if (started.next === "verify_email")
        return void html(res, 200, checkEmailPage(input.email));
      res.redirect(303, `/signup/status?token=${started.token}`);
    }
  );

  router.get("/signup/verify", async (req, res) => {
    const config = signupSettings();
    const value = token(req);
    if (!config.ok || !value) return void html(res, 404, notFoundPage());
    const status = await verifySignup(config.settings, value);
    if (!status) return void html(res, 404, notFoundPage());
    res.redirect(303, `/signup/status?token=${value}`);
  });

  router.get("/signup/status", async (req, res) => {
    const config = signupSettings();
    const value = token(req);
    if (!config.ok || !value) return void html(res, 404, notFoundPage());
    const status = await signupStatus(config.settings, value);
    if (!status) return void html(res, 404, notFoundPage());
    html(res, 200, statusPage(status));
  });

  router.get("/legal/:document", (req, res) => {
    const key = req.params.document;
    const body = isLegalDocument(key) ? legalHtml(key) : null;
    if (!isLegalDocument(key) || !body)
      return void html(res, 404, notFoundPage());
    html(
      res,
      200,
      legalPage(
        LEGAL_DOCUMENTS[key],
        body,
        (Object.keys(LEGAL_DOCUMENTS) as LegalDocument[]).map(doc => ({
          href: `/legal/${doc}`,
          label: LEGAL_DOCUMENTS[doc],
          current: doc === key,
        }))
      )
    );
  });

  router.use(
    "/api",
    (_req, res) => void res.status(404).json({ error: "Not found" })
  );
  router.use((_req, res) => void html(res, 404, notFoundPage()));
  return router;
}

/** Mount before company routing. Does nothing unless PLATFORM_HOST is set on a shared-hosting server. */
export function registerPlatform(app: Express) {
  const host = platformHost();
  if (!sharedHosting() || !host) return false;
  const hosts = platformHosts();
  if (
    configuredTenants().some(tenant =>
      tenant.hosts.some(h => hosts.includes(h))
    )
  )
    throw new Error(
      "PLATFORM_HOST or a PLATFORM_ALIASES entry is already a company's hostname"
    );
  const router = createPlatformRouter();
  app.use((req, res, next) =>
    hosts.includes(hostOf(req)) ? router(req, res, next) : next()
  );
  if (hosts.length > 1)
    console.log(`[platform] also answering on ${hosts.slice(1).join(", ")}`);
  const signup = signupSettings();
  console.log(
    signup.ok
      ? `[platform] signup is open on ${host}`
      : `[platform] signup is closed (${signup.reason})`
  );
  return true;
}
