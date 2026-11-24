import express, { type Request, type RequestHandler } from "express";
import { parse as parseCookieHeader } from "cookie";
import { COOKIE_NAME } from "@shared/const";

/** Sign-in, setup and API-token calls are small. Anything larger must come from a signed-in session. */
export const ANONYMOUS_BODY_LIMIT = "1mb";
/** Signed-in uploads (photos, attachments, offline sync) travel as JSON. */
export const SESSION_BODY_LIMIT = "50mb";

type Verify = (token: string) => Promise<unknown>;

function sessionToken(req: Request): string | null {
  const cookie = req.headers.cookie
    ? parseCookieHeader(req.headers.cookie)[COOKIE_NAME]
    : undefined;
  if (cookie) return cookie;
  // REST API tokens (/api/v2) are not sessions; do not run them through session verification.
  if (req.path.startsWith("/api/v2")) return null;
  const header = req.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ")
    ? header.slice(7)
    : null;
}

/**
 * JSON / form body parsing with the size limit chosen by whether the caller holds a valid session.
 * Before this, anyone on the internet could make the server buffer 50 MB per request without signing in.
 * Verifying the session here is a signature check only (no database read).
 */
export function sessionAwareBodyParsers(verify: Verify): RequestHandler {
  const parsers = (limit: string) =>
    [
      express.json({ limit }),
      express.urlencoded({ limit, extended: true }),
    ] as const;
  const anonymous = parsers(ANONYMOUS_BODY_LIMIT);
  const session = parsers(SESSION_BODY_LIMIT);
  return async (req, res, next) => {
    let signedIn = false;
    const hasBody =
      req.headers["content-length"] !== undefined ||
      req.headers["transfer-encoding"] !== undefined;
    const token = hasBody ? sessionToken(req) : null;
    if (token) {
      try {
        signedIn = !!(await verify(token));
      } catch {
        signedIn = false;
      }
    }
    const [json, urlencoded] = signedIn ? session : anonymous;
    json(req, res, error => (error ? next(error) : urlencoded(req, res, next)));
  };
}
