import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { currentTenant } from "../tenancy";
import { reportTiming } from "./monitoring";
import { recordRequest } from "./requestStats";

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
 * The same numbers are counted per company for the traffic report (see requestStats.ts).
 * REQUEST_LOG=off turns the lines off; the counting stays on.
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
    if (QUIET.test(req.path)) return next();
    const started = now();
    const company = currentTenant()?.id;
    const method = req.method;
    const path = req.path.slice(0, 200);
    let done = false;
    const finish = (aborted: boolean) => {
      if (done) return;
      done = true;
      const status = aborted ? 499 : res.statusCode;
      const ms = Math.round(now() - started);
      // Counted whether or not the lines are printed: the traffic report reads these numbers.
      recordRequest(company, status, ms);
      // A sample of these also goes to error monitoring as a timing by route (see monitoring.ts).
      if (!aborted) reportTiming({ method, path, status, ms, company });
      if (!enabled) return;
      log(
        JSON.stringify({
          event: "request",
          method,
          path,
          // A client that hung up before the answer was complete has no status to report.
          status,
          ms,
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
