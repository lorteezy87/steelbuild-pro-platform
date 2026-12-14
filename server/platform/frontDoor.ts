import { canonicalOrigin, registerSeo } from "./seo";
import type { Request, Response, Router } from "express";
import mysql from "mysql2/promise";
import {
  beginOidcLogin,
  completeOidcLogin,
  oidcConfig,
  OidcStateError,
  type OidcOverride,
} from "../_core/oidc";
import { listServedCompanies } from "../control/store";
import { FEATURE_PAGES, renderFeaturePage } from "./featurePages";
import { landingPage, landingPolicy } from "./landing";
import {
  chooseWorkspacePage,
  noWorkspacePage,
  signInFailedPage,
} from "./pages";
import { platformHost, signupSettings } from "./signup";
import { primaryHost } from "./primaryHost";

/**
 * One address for everyone. A person signs in on the service's own hostname with the same provider
 * every company uses; the proven identity is then looked up in each company, and the browser is sent
 * to that company's workspace, where the provider signs them straight in. Nobody has to know, type or
 * remember a company address, and nothing is revealed about which addresses or companies exist
 * before the provider has vouched for the person.
 *
 * No session is created here. This host never holds company data and cannot act for anyone; it only
 * redirects, and each company still makes its own decision when the browser arrives.
 */

/** Every hostname that is the service itself: PLATFORM_HOST plus PLATFORM_ALIASES (comma separated). */
export function platformHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  const main = platformHost(env);
  if (!main) return [];
  const aliases = (env.PLATFORM_ALIASES ?? "")
    .split(",")
    .map(h => h.trim().toLowerCase())
    .filter(h => /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(h));
  return [...new Set([main, ...aliases])];
}

const hostOf = (req: Request) =>
  (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();

/** Provider settings and this host's own callback, only for a hostname that is the service itself. */
function override(req: Request): OidcOverride | null {
  const host = hostOf(req);
  if (!platformHosts().includes(host)) return null;
  const config = oidcConfig(process.env);
  return config
    ? { config, callbackUrl: `https://${host}/api/oidc/callback` }
    : null;
}

export type Workspace = { id: string; name: string; url: string };

type Lookup = (databaseUrl: string, openId: string) => Promise<boolean>;

const isMember: Lookup = async (databaseUrl, openId) => {
  const conn = await mysql.createConnection({
    uri: databaseUrl,
    connectTimeout: 4000,
  });
  try {
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      "SELECT 1 FROM users WHERE openId = ? AND isActive = 1 LIMIT 1",
      [openId]
    );
    return rows.length > 0;
  } finally {
    await conn.end().catch(() => undefined);
  }
};
let lookup: Lookup = isMember;
/** Tests replace the per-company query. */
export const setWorkspaceLookup = (fn: Lookup | null) =>
  (lookup = fn ?? isMember);

/**
 * Companies this identity can enter: ones where it is an active member, and ones it just created
 * and has not signed in to yet (matched on the provider-verified address the signup recorded).
 * A company that cannot be reached is skipped, never guessed.
 */
export async function findWorkspaces(identity: {
  openId: string;
  verifiedEmail: string | null;
}): Promise<Workspace[]> {
  const companies = (await listServedCompanies()).filter(
    c => c.status === "active" && c.hosts.length > 0
  );
  const email = identity.verifiedEmail?.trim().toLowerCase() || null;
  const found: Workspace[] = [];
  const queue = [...companies];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const member = await lookup(c.config.databaseUrl, identity.openId).catch(
        () => false
      );
      if (member || (email && c.billingEmail?.trim().toLowerCase() === email))
        found.push({
          id: c.id,
          name: c.name,
          url: `https://${primaryHost(c.hosts)}/api/auth/login`,
        });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

/** Where the front page sends people who want to talk to someone. CONTACT_EMAIL overrides it. */
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;
export function contactEmail(env: NodeJS.ProcessEnv = process.env) {
  const value = env.CONTACT_EMAIL?.trim() ?? "";
  return EMAIL.test(value) ? value : "nick@steelbuild-pro.com";
}

export function registerFrontDoor(
  router: Router,
  html: (res: Response, status: number, body: string) => unknown
) {
  const signupOpen = () => signupSettings().ok;

  // The public front page. It is the same for every visitor, so it may be revalidated instead of
  // refetched, and it carries its own policy that adds same-origin fonts and images and nothing else.
  registerSeo(router);
  router.get("/", (req, res) => {
    const signup = signupSettings();
    res
      .status(200)
      .set({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        "Content-Security-Policy": landingPolicy,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "same-origin",
        "X-Frame-Options": "DENY",
      })
      .send(
        landingPage({
          signupOpen: signup.ok,
          needsCode: signup.ok && signup.settings.accessCode != null,
          trialDays: signup.ok ? signup.settings.trialDays : 14,
          contactEmail: contactEmail(),
          origin: `https://${req.hostname}`,
          canonicalOrigin: canonicalOrigin(),
        })
      );
  });

  // Directories and referral links ask for a pricing address. The prices are a section of the front page,
  // so /pricing goes there instead of answering "Page not found".
  router.get("/pricing", (_req, res) => {
    res.redirect(302, "/#pricing");
  });

  // One page per part of the product, for the searches the front page cannot answer on its own.
  for (const feature of FEATURE_PAGES)
    router.get(feature.path, (req, res) => {
      const signup = signupSettings();
      res
        .status(200)
        .set({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
          "Content-Security-Policy": landingPolicy,
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "same-origin",
          "X-Frame-Options": "DENY",
        })
        .send(
          renderFeaturePage(feature, {
            signupOpen: signup.ok,
            needsCode: signup.ok && signup.settings.accessCode != null,
            trialDays: signup.ok ? signup.settings.trialDays : 14,
            contactEmail: contactEmail(),
            origin: `https://${req.hostname}`,
            canonicalOrigin: canonicalOrigin(),
          })
        );
    });

  router.get("/signin", async (req, res) => {
    const settings = override(req);
    if (!settings) return void html(res, 503, signInFailedPage());
    try {
      res.set("Cache-Control", "no-store");
      res.redirect(302, await beginOidcLogin(req, res, settings));
    } catch (error) {
      console.error(
        "[front door] sign-in start failed:",
        error instanceof Error ? error.message : "unknown error"
      );
      html(res, 502, signInFailedPage());
    }
  });

  router.get("/api/oidc/callback", async (req, res) => {
    const settings = override(req);
    if (!settings) return void html(res, 503, signInFailedPage());
    // Cancelled or refused at the provider: back to the start, nothing to report.
    if (typeof req.query.error === "string") return res.redirect(302, "/");
    try {
      const identity = await completeOidcLogin(req, res, settings);
      const workspaces = await findWorkspaces({
        openId: identity.openId,
        verifiedEmail: identity.emailVerified ? identity.email : null,
      });
      if (workspaces.length === 1) return res.redirect(302, workspaces[0].url);
      html(
        res,
        200,
        workspaces.length
          ? chooseWorkspacePage(workspaces)
          : noWorkspacePage(signupOpen())
      );
    } catch (error) {
      if (!(error instanceof OidcStateError))
        console.error(
          "[front door] sign-in failed:",
          error instanceof Error ? error.message : "unknown error"
        );
      html(res, 400, signInFailedPage());
    }
  });
}
