import type { CookieOptions, Request } from "express";
import { sharedHosting } from "../tenancy";

export function getSessionCookieOptions(_req: Request): CookieOptions {
  if (sharedHosting())
    return { httpOnly: true, path: "/", sameSite: "lax", secure: true };
  // Self-hosted (LOCAL_MODE + PUBLIC_ORIGIN) is HTTPS-only behind the host's proxy.
  if (process.env.LOCAL_MODE === "true")
    return {
      httpOnly: true,
      path: "/",
      sameSite: "strict",
      secure: !!process.env.PUBLIC_ORIGIN?.trim(),
    };
  // Preview is public HTTPS in a cross-site frame even when the upstream request is HTTP.
  return { httpOnly: true, path: "/", sameSite: "none", secure: true };
}
