import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import type { Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { currentTenant, requireTenant, sharedHosting } from "../tenancy";

/**
 * Standards-based sign-in (OpenID Connect, authorization code flow with PKCE).
 *
 * Works with any compliant provider (WorkOS AuthKit, Auth0, Clerk, Microsoft Entra, Google, Okta): the
 * provider is configuration, not code. Enabled per company by OIDC_ISSUER, OIDC_CLIENT_ID and
 * OIDC_CLIENT_SECRET. The provider only proves who the person is; membership, roles and the session
 * cookie stay inside this application, exactly as with the previous sign-in.
 *
 * Shared hosting only: there, membership is provisioned by an operator or an approved invitation, so an
 * unknown person who signs in at the provider gets nothing. Single-company deployments keep the built-in
 * password sign-in, where the first account is protected by the setup code.
 */

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
};

export type OidcIdentity = {
  openId: string;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  loginMethod: string;
};

/** One-time, HttpOnly record of an in-flight login: CSRF state, replay nonce and the PKCE verifier. */
export const OIDC_TX_COOKIE = "__Host-oidc_tx";
const TX_MAX_AGE_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;
const DISCOVERY_TTL_MS = 60 * 60_000;
/** Signature algorithms accepted on ID tokens. Symmetric ("HS*") and "none" are never accepted. */
const ID_TOKEN_ALGS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
];

function httpsUrl(value: string, what: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${what} is not a valid URL`);
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error(`${what} must be an https URL without credentials`);
  return url;
}

/** Trailing slashes are not significant when comparing issuers. */
const normalizeIssuer = (issuer: string) => issuer.replace(/\/+$/, "");

/** The company's sign-in provider, or null when standards-based sign-in is not configured. */
export function oidcConfig(
  env: Record<string, string | undefined> | undefined = sharedHosting()
    ? currentTenant()?.env
    : undefined
): OidcConfig | null {
  if (!env) return null;
  const issuer = env.OIDC_ISSUER?.trim();
  if (!issuer) return null;
  const clientId = env.OIDC_CLIENT_ID?.trim();
  const clientSecret = env.OIDC_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret)
    throw new Error(
      "OIDC_CLIENT_ID and OIDC_CLIENT_SECRET are required with OIDC_ISSUER"
    );
  httpsUrl(issuer, "OIDC_ISSUER");
  return { issuer: normalizeIssuer(issuer), clientId, clientSecret };
}

export const oidcEnabled = () => {
  try {
    return oidcConfig() !== null;
  } catch {
    return false;
  }
};

/**
 * Stable application user ID for a provider subject. `users.openId` holds 64 characters, so an unusually
 * long subject is replaced by its SHA-256 digest (still stable, still unique per subject).
 */
export function oidcOpenId(subject: string): string {
  const id = `oidc:${subject}`;
  if (id.length <= 64) return id;
  return `oidc:${createHash("sha256").update(subject).digest("hex").slice(0, 59)}`;
}

type Discovery = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string | null;
  jwks: ReturnType<typeof createRemoteJWKSet>;
};
const discoveries = new Map<string, { at: number; value: Discovery }>();

/** Test hook: forget cached provider metadata. */
export function resetOidcDiscovery() {
  discoveries.clear();
}

async function fetchJson(
  url: string,
  init?: RequestInit
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!response.ok || !body || typeof body !== "object") {
    const reason =
      body && typeof body.error === "string" ? `: ${body.error}` : "";
    throw new Error(
      `Sign-in provider returned ${response.status}${reason}`.slice(0, 200)
    );
  }
  return body;
}

async function discover(config: OidcConfig): Promise<Discovery> {
  const cached = discoveries.get(config.issuer);
  if (cached && Date.now() - cached.at < DISCOVERY_TTL_MS) return cached.value;
  const meta = await fetchJson(
    `${config.issuer}/.well-known/openid-configuration`
  );
  // The document must describe the issuer we asked for, or another party could answer for it.
  if (
    typeof meta.issuer !== "string" ||
    normalizeIssuer(meta.issuer) !== config.issuer
  )
    throw new Error("Sign-in provider metadata names a different issuer");
  const endpoint = (key: string, required: boolean) => {
    const value = meta[key];
    if (typeof value !== "string" || !value) {
      if (required) throw new Error(`Sign-in provider metadata lacks ${key}`);
      return null;
    }
    return httpsUrl(value, key).toString();
  };
  const methods = meta.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256"))
    throw new Error("Sign-in provider does not support PKCE (S256)");
  const value: Discovery = {
    authorizationEndpoint: endpoint("authorization_endpoint", true)!,
    tokenEndpoint: endpoint("token_endpoint", true)!,
    userinfoEndpoint: endpoint("userinfo_endpoint", false),
    jwks: createRemoteJWKSet(new URL(endpoint("jwks_uri", true)!), {
      timeoutDuration: FETCH_TIMEOUT_MS,
    }),
  };
  discoveries.set(config.issuer, { at: Date.now(), value });
  return value;
}

const b64url = (bytes: Buffer) => bytes.toString("base64url");
const randomToken = () => b64url(randomBytes(32));

/**
 * Where the provider sends the browser back to: this company's own hostname, checked against the
 * registry. A request header alone never decides it.
 */
export function oidcCallbackUrl(req: Request): string {
  const host = String(req.headers.host ?? "").toLowerCase();
  const hostname = host.replace(/:\d+$/, "");
  if (!requireTenant().hosts.includes(hostname))
    throw new Error("Unknown company host");
  return `https://${host}/api/oidc/callback`;
}

const txCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
};

type Transaction = { state: string; nonce: string; verifier: string };

/** Start a login: remember the one-time values in an HttpOnly cookie and return the provider URL. */
/**
 * The platform's own front door signs people in before any company is known, so it supplies its
 * provider settings and its own, already validated, callback address instead of a company's.
 */
export type OidcOverride = { config: OidcConfig; callbackUrl: string };

export async function beginOidcLogin(
  req: Request,
  res: Response,
  override?: OidcOverride
): Promise<string> {
  const config = override?.config ?? oidcConfig();
  if (!config) throw new Error("Standards-based sign-in is not configured");
  const discovery = await discover(config);
  const tx: Transaction = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(),
  };
  res.cookie(OIDC_TX_COOKIE, b64url(Buffer.from(JSON.stringify(tx), "utf8")), {
    ...txCookieOptions,
    maxAge: TX_MAX_AGE_MS,
  });
  const url = new URL(discovery.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set(
    "redirect_uri",
    override?.callbackUrl ?? oidcCallbackUrl(req)
  );
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("state", tx.state);
  url.searchParams.set("nonce", tx.nonce);
  url.searchParams.set(
    "code_challenge",
    b64url(createHash("sha256").update(tx.verifier).digest())
  );
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function readTransaction(req: Request): Transaction | null {
  const raw = parseCookieHeader(req.headers.cookie ?? "")[OIDC_TX_COOKIE];
  if (!raw || raw.length > 1024) return null;
  try {
    const tx = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      tx &&
      typeof tx.state === "string" &&
      typeof tx.nonce === "string" &&
      typeof tx.verifier === "string"
    )
      return tx;
  } catch {
    // Malformed cookie: treated the same as a missing one.
  }
  return null;
}

const sameText = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class OidcStateError extends Error {}

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

/**
 * Finish a login: check the one-time state, trade the code for tokens and verify the ID token's
 * signature, issuer, audience, expiry and nonce. Throws OidcStateError when the browser did not start
 * this login (CSRF), and a plain Error for anything the provider got wrong.
 */
export async function completeOidcLogin(
  req: Request,
  res: Response,
  override?: OidcOverride
): Promise<OidcIdentity> {
  const config = override?.config ?? oidcConfig();
  if (!config) throw new Error("Standards-based sign-in is not configured");
  const tx = readTransaction(req);
  res.clearCookie(OIDC_TX_COOKIE, txCookieOptions);
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!tx || !state || !sameText(state, tx.state))
    throw new OidcStateError("invalid sign-in state");
  if (!code || code.length > 4096)
    throw new Error("Authorization code missing");

  const discovery = await discover(config);
  const tokens = await fetchJson(discovery.tokenEndpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: override?.callbackUrl ?? oidcCallbackUrl(req),
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code_verifier: tx.verifier,
    }),
  });
  if (typeof tokens.id_token !== "string")
    throw new Error("Sign-in provider returned no ID token");

  let claims: JWTPayload;
  try {
    ({ payload: claims } = await jwtVerify(tokens.id_token, discovery.jwks, {
      audience: config.clientId,
      algorithms: ID_TOKEN_ALGS,
      clockTolerance: 60,
    }));
  } catch (error) {
    throw new Error(
      `ID token rejected: ${error instanceof Error ? error.message : "invalid"}`.slice(
        0,
        200
      )
    );
  }
  if (
    typeof claims.iss !== "string" ||
    normalizeIssuer(claims.iss) !== config.issuer
  )
    throw new Error("ID token rejected: unexpected issuer");
  if (typeof claims.nonce !== "string" || !sameText(claims.nonce, tx.nonce))
    throw new Error("ID token rejected: nonce mismatch");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255)
    throw new Error("ID token rejected: subject missing");

  let profile: Record<string, unknown> = claims;
  // Some providers put the profile only on the userinfo endpoint. It must describe the same subject.
  if (
    !text(claims.email, 320) &&
    discovery.userinfoEndpoint &&
    typeof tokens.access_token === "string"
  ) {
    try {
      const info = await fetchJson(discovery.userinfoEndpoint, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (info.sub === claims.sub) profile = { ...claims, ...info };
    } catch {
      // The profile is optional; the verified subject is enough to identify a member.
    }
  }
  const name =
    text(profile.name, 200) ??
    text(
      [profile.given_name, profile.family_name]
        .filter(part => typeof part === "string")
        .join(" "),
      200
    );
  return {
    openId: oidcOpenId(claims.sub),
    name,
    email: text(profile.email, 320)?.toLowerCase() ?? null,
    emailVerified: profile.email_verified === true,
    loginMethod: "oidc",
  };
}
