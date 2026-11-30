import type { Express, Request } from "express";

/** One year. Browsers that have seen the site over HTTPS refuse plain HTTP for it afterwards. */
const HSTS = "max-age=31536000";

function overHttps(req: Request) {
  const forwarded = req.headers["x-forwarded-proto"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]
    .trim();
  return req.secure || first === "https";
}

/**
 * Headers every response carries, on every hostname and in every hosting mode:
 * - X-Content-Type-Options: the browser must not guess a file's type.
 * - Referrer-Policy: other sites learn the origin at most, never a job or record address.
 * - X-Frame-Options: other sites cannot put the app in a frame (clickjacking). The app's own
 *   viewers frame same-origin content, so SAMEORIGIN, not DENY.
 * - Strict-Transport-Security: only on requests that arrived over HTTPS, so local use is unaffected.
 * The page Content-Security-Policy is separate (csp.ts).
 */
export function registerSecurityHeaders(app: Express) {
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    if (overHttps(req)) res.setHeader("Strict-Transport-Security", HSTS);
    next();
  });
}
