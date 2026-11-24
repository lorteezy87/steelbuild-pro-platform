import { INVITE_COOKIE, claimInvite } from "../services/invitations";
import {
  COOKIE_NAME,
  ONE_YEAR_MS,
  OAUTH_STATE_COOKIE,
  decodeOAuthState,
} from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";
import { sharedHosting, requireTenant } from "../tenancy";
import { claimFirstAdmin } from "../services/firstAdmin";
import {
  OIDC_TX_COOKIE,
  OidcStateError,
  beginOidcLogin,
  completeOidcLogin,
  oidcEnabled,
} from "./oidc";

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");

    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }

    // CSRF guard: the nonce in `state` must match the one-time cookie that
    // startLogin set in the browser that began this login. An attacker can
    // forge `state`, but cannot plant this cookie in the victim's browser.
    const { nonce, redirectUri } = decodeOAuthState(state);
    if (sharedHosting()) {
      try {
        const redirect = new URL(redirectUri);
        const host = req.headers.host?.toLowerCase();
        if (
          redirect.protocol !== "https:" ||
          redirect.host.toLowerCase() !== host ||
          !requireTenant().hosts.includes(redirect.hostname.toLowerCase()) ||
          redirect.pathname !== "/api/oauth/callback" ||
          redirect.username ||
          redirect.password
        ) {
          res.status(403).json({ error: "invalid tenant redirect" });
          return;
        }
      } catch {
        res.status(403).json({ error: "invalid tenant redirect" });
        return;
      }
    }
    const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[
      OAUTH_STATE_COOKIE
    ];
    if (!nonce || nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/",
      secure: true,
      sameSite: "none",
    });

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);

      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }

      await finishSignIn(req, res, {
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
      });
    } catch (error) {
      console.error(
        "[OAuth] Callback failed",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });

  // Standards-based sign-in (OpenID Connect). Present only for companies configured with OIDC_ISSUER.
  app.get("/api/auth/login", async (req: Request, res: Response) => {
    if (!oidcEnabled()) {
      res.status(404).json({ error: "Sign-in provider is not configured" });
      return;
    }
    try {
      res.set("Cache-Control", "no-store");
      res.redirect(302, await beginOidcLogin(req, res));
    } catch (error) {
      console.error(
        "[OIDC] Login start failed",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(502).json({ error: "Sign-in provider is unavailable" });
    }
  });

  app.get("/api/oidc/callback", async (req: Request, res: Response) => {
    if (!oidcEnabled()) {
      res.status(404).json({ error: "Sign-in provider is not configured" });
      return;
    }
    res.set("Cache-Control", "no-store");
    // The person cancelled, or the provider refused, before any code was issued.
    if (typeof req.query.error === "string") {
      res.clearCookie(OIDC_TX_COOKIE, {
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
      });
      res.redirect(302, "/");
      return;
    }
    try {
      const identity = await completeOidcLogin(req, res);
      await finishSignIn(
        req,
        res,
        {
          openId: identity.openId,
          name: identity.name,
          // An address the provider has not verified is never stored or used to match a person.
          email: identity.emailVerified ? identity.email : undefined,
          verifiedEmail: identity.emailVerified ? identity.email : null,
          loginMethod: identity.loginMethod,
        },
        OIDC_SESSION_MS
      );
    } catch (error) {
      if (error instanceof OidcStateError) {
        res.status(403).json({ error: "invalid sign-in state" });
        return;
      }
      console.error(
        "[OIDC] Callback failed",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(500).json({ error: "Sign-in failed" });
    }
  });
}

/** Sessions issued after standards-based sign-in. The provider is asked again after this long. */
export const OIDC_SESSION_MS = 30 * 24 * 60 * 60 * 1000;

type SignedInIdentity = {
  openId: string;
  name: string | null;
  email: string | null | undefined;
  /** Set only when the provider itself vouches for the address. */
  verifiedEmail?: string | null;
  loginMethod: string | null;
};

/**
 * Shared tail of every hosted sign-in, whichever provider proved the identity: claim a pending
 * invitation, require active membership in shared hosting, record the sign-in and issue the session.
 */
async function finishSignIn(
  req: Request,
  res: Response,
  identity: SignedInIdentity,
  sessionMs: number = ONE_YEAR_MS
) {
  const inviteToken = parseCookieHeader(req.headers.cookie ?? "")[
    INVITE_COOKIE
  ];
  if (sharedHosting() && inviteToken) {
    res.clearCookie(INVITE_COOKIE, {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    });
    try {
      await claimInvite(inviteToken, identity);
    } catch {
      res
        .status(403)
        .json({ error: "Invitation is invalid, expired, or already used" });
      return;
    }
    res.redirect(302, "/join?claimed=1");
    return;
  }
  if (sharedHosting()) {
    let member = await db.getUserByOpenId(identity.openId);
    // A company created by the hosted bootstrap starts empty; see services/firstAdmin.ts.
    if (!member && (await claimFirstAdmin(identity)))
      member = await db.getUserByOpenId(identity.openId);
    if (!member?.isActive || member.accessType === "passive") {
      res.status(403).json({ error: "Active tenant membership required" });
      return;
    }
  }
  await db.upsertUser({
    openId: identity.openId,
    name: identity.name,
    email: identity.email,
    loginMethod: identity.loginMethod,
    lastSignedIn: new Date(),
  });

  const sessionToken = await sdk.createSessionToken(identity.openId, {
    name: identity.name || "",
    expiresInMs: sessionMs,
  });

  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, sessionToken, {
    ...cookieOptions,
    maxAge: sessionMs,
  });

  res.redirect(302, "/");
}
