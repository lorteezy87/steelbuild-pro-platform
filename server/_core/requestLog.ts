import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { currentTenant } from "../tenancy";

type Options = {
  log?: (line: string) => void;
  now?: () => number;
  enabled?: boolean;
};

/** Checked every few seconds by the host and the uptime monitor; logging them would bury everything else. */
const QUIET = /^\/api\/(health|ready)$/;

/**
 * One structured line per API request: method, path, status, how long it took, the company and the
 * request ID (the same ID the browser receives in X-Request-Id and that error reports carry). Paths
 * only, never query strings or bodies. Pages and static files are not logged.
 *
 * These lines are what the latency and error-rate numbers are computed from. REQUEST_LOG=off turns
 * them off.
 */
export function requestLog(options: Options = {}): RequestHandler {
  const log = options.log ?? (line => console.log(line));
  const now = options.now ?? (() => performance.now());
  const enabled = options.enabled ?? process.env.REQUEST_LOG !== "off";
  return (req, res, next) => {
    if (!req.path.startsWith("/api/")) return next();
    // Every API response gets an ID, whether or not company routing already set one.
    let requestId = res.getHeader("X-Request-Id");
    if (typeof requestId !== "string") {
      requestId = randomUUID();
      res.setHeader("X-Request-Id", requestId);
    }
    if (!enabled || QUIET.test(req.path)) return next();
    const started = now();
    const company = currentTenant()?.id;
    const method = req.method;
    const path = req.path.slice(0, 200);
    let done = false;
    const finish = (aborted: boolean) => {
      if (done) return;
      done = true;
      log(
        JSON.stringify({
          event: "request",
          method,
          path,
          // A client that hung up before the answer was complete has no status to report.
          status: aborted ? 499 : res.statusCode,
          ms: Math.round(now() - started),
          company,
          requestId,
        })
      );
    };
    res.once("finish", () => finish(false));
    res.once("close", () => finish(!res.writableFinished));
    next();
  };
}
