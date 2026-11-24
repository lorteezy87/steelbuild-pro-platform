import type { Server } from "http";

type Options = {
  /** How long in-flight requests get before the process exits anyway. */
  timeoutMs?: number;
  exit?: (code: number) => void;
  log?: (message: string) => void;
  signals?: NodeJS.Signals[];
};

/**
 * Deploys and restarts send SIGTERM. Stop accepting connections, let requests already in progress finish
 * (a save cut off mid-flight looks like a lost edit), then exit. A second signal or the timeout exits at once.
 */
export function installGracefulShutdown(server: Server, options: Options = {}) {
  const timeoutMs =
    options.timeoutMs ?? Number(process.env.SHUTDOWN_GRACE_MS || 10_000);
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.log ?? ((message: string) => console.log(message));
  let closing = false;

  /** `code` is the exit status once requests finish: 0 for a normal stop, 1 when stopping because of a fault. */
  const shutdown = (signal: string, code = 0) => {
    if (closing) {
      log(`[shutdown] ${signal} received again; exiting now`);
      return exit(1);
    }
    closing = true;
    log(
      `[shutdown] ${signal} received; finishing requests in progress (up to ${Math.round(timeoutMs / 1000)}s)`
    );
    const force = setTimeout(() => {
      log("[shutdown] requests still open after the grace period; exiting");
      exit(1);
    }, timeoutMs);
    force.unref?.();
    server.close(() => {
      clearTimeout(force);
      log("[shutdown] all requests finished; exiting");
      exit(code);
    });
    // Keep-alive sockets with no request in progress would otherwise hold the server open.
    server.closeIdleConnections?.();
  };

  const handlers = (options.signals ?? ["SIGTERM", "SIGINT"]).map(signal => {
    const handler = () => shutdown(signal);
    process.on(signal, handler);
    return [signal, handler] as const;
  });

  return {
    shutdown,
    isClosing: () => closing,
    /** Test helper: remove the process listeners. */
    dispose: () =>
      handlers.forEach(([signal, handler]) => process.off(signal, handler)),
  };
}
