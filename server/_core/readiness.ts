import express, { type Express, type RequestHandler } from "express";

type Deps = {
  /** Resolves when the database answers; rejects otherwise. */
  pingDatabase: () => Promise<unknown>;
  backupHealth: () => string;
  isClosing: () => boolean;
  timeoutMs?: number;
};

/**
 * /api/health says the process is up (kept as is for the host). /api/ready says the app can actually serve:
 * the database answers and the server is not shutting down. Point an outside uptime monitor at /api/ready.
 * The body also carries the off-site backup health ("ok" | "pending" | "stale" | "failed" | "off") so the same
 * monitor can alert on a missing backup. No detail beyond those words is exposed: the endpoint is public.
 */
export function registerReadiness(app: Express, deps: Deps) {
  app.get("/api/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const backup = deps.backupHealth();
    if (deps.isClosing())
      return void res
        .status(503)
        .json({ status: "stopping", database: "unknown", backup });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        deps.pingDatabase(),
        new Promise((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("timeout")),
            deps.timeoutMs ?? 3_000
          );
        }),
      ]);
      res.json({ status: "ok", database: "ok", backup });
    } catch {
      res.status(503).json({ status: "unavailable", database: "down", backup });
    } finally {
      clearTimeout(timer);
    }
  });
}

/**
 * The hosting platform's own health checker calls from a hostname that belongs to no company
 * (Railway uses healthcheck.railway.app), so company routing would turn it away. This answers
 * /api/ready for that one hostname only, ahead of company routing. Every other host passes through
 * untouched. HEALTHCHECK_HOST changes the hostname; "off" disables it.
 */
export function healthcheckHost(env: NodeJS.ProcessEnv = process.env) {
  const value = env.HEALTHCHECK_HOST?.trim().toLowerCase();
  if (value === "off") return null;
  return value && /^[a-z0-9.-]+$/.test(value)
    ? value
    : "healthcheck.railway.app";
}

export function platformHealthcheck(
  deps: Deps,
  host: string | null = healthcheckHost()
): RequestHandler {
  const router = express.Router();
  registerReadiness(router as unknown as Express, deps);
  return (req, res, next) => {
    const asked = String(req.headers.host ?? "")
      .replace(/:\d+$/, "")
      .toLowerCase();
    if (!host || asked !== host || req.path !== "/api/ready") return next();
    router(req, res, next);
  };
}
