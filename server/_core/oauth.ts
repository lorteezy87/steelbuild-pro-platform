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
          await claimInvite(inviteToken, userInfo);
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
        const member = await db.getUserByOpenId(userInfo.openId);
        if (!member?.isActive || member.accessType === "passive") {
          res.status(403).json({ error: "Active tenant membership required" });
          return;
        }
      }
      await db.upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: new Date(),
      });

      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS,
      });

      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, {
        ...cookieOptions,
        maxAge: ONE_YEAR_MS,
      });

      res.redirect(302, "/");
    } catch (error) {
      console.error(
        "[OAuth] Callback failed",
        error instanceof Error ? error.message : "unknown error"
      );
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}
