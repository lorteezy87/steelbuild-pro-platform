import type { Express } from "express";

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
