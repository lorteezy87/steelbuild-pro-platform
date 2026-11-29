import type {
  ErrorRequestHandler,
  Request,
  Response,
  NextFunction,
} from "express";
// Express 4 keeps its route layer here; Express 5 forwards rejected handlers itself and this patch becomes a no-op.
import Layer from "express/lib/router/layer.js";
import { reportError } from "./monitoring";

type Log = (line: string) => void;
const PATCHED = Symbol.for("steelbuild.asyncRoutes");

/**
 * Express 4 ignores the promise an `async` route returns. When such a route rejects outside its own
 * try/catch (a database connection dropping mid-request is enough), Node treats it as an unhandled rejection
 * and ends the process: every signed-in user loses the request they had in flight. Forward the rejection to
 * the error handler instead, so the one request fails with a 500 and the server keeps serving.
 */
export function forwardAsyncRouteErrors() {
  const proto = (Layer as any).prototype;
  if (proto[PATCHED]) return;
  proto[PATCHED] = true;
  proto.handle_request = function handle(
    this: { handle: (...args: unknown[]) => unknown },
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    const fn = this.handle;
    // Error handlers (four arguments) are skipped on the normal path, exactly as Express does.
    if (fn.length > 3) return next();
    try {
      const result = fn(req, res, next) as { then?: unknown } | undefined;
      if (result && typeof result.then === "function") {
        result.then(undefined, (error: unknown) =>
          next(error ?? new Error("Route rejected without a reason"))
        );
      }
    } catch (error) {
      next(error);
    }
  };
}

function statusOf(error: unknown) {
  const value = Number((error as any)?.status ?? (error as any)?.statusCode);
  return Number.isInteger(value) && value >= 400 && value <= 599 ? value : 500;
}

/**
 * Last middleware. Logs one structured line and answers without a stack trace or internal message.
 * Client mistakes the body parser reports (too large, malformed JSON) keep their own 4xx status.
 */
export function finalErrorHandler(
  log: Log = line => console.error(line)
): ErrorRequestHandler {
  return (error, req, res, _next) => {
    const status = statusOf(error);
    log(
      JSON.stringify({
        event: "request_error",
        method: req.method,
        path: req.path,
        status,
        type:
          typeof (error as any)?.type === "string"
            ? (error as any).type
            : undefined,
        message:
          status >= 500
            ? String((error as any)?.message ?? error).slice(0, 500)
            : undefined,
      })
    );
    if (status >= 500) {
      const requestId = res.getHeader("X-Request-Id");
      reportError(error, {
        kind: "request",
        method: req.method,
        route: req.path,
        requestId: typeof requestId === "string" ? requestId : undefined,
      });
    }
    // A response already under way cannot be turned into an error page; cut it so the client sees a failure.
    if (res.headersSent) return void req.socket.destroy();
    const text =
      status === 413
        ? "Request is too large"
        : status >= 500
          ? "Internal server error"
          : "Bad request";
    if (req.path.startsWith("/api/")) res.status(status).json({ error: text });
    else res.status(status).type("text/plain").send(text);
  };
}

type ProcessLike = Pick<NodeJS.Process, "on" | "off">;

/**
 * Background work (timers, sweeps, fire-and-forget saves) can also reject with nobody listening.
 * Log and keep serving: the request path is already covered above, and one failed sweep must not restart the app.
 * A thrown exception nobody caught is different: the process may be half-way through anything, so finish
 * requests in progress and exit non-zero for the host to restart it.
 */
export function installProcessErrorHandlers(options: {
  onFatal: (reason: string) => void;
  log?: Log;
  target?: ProcessLike;
}) {
  const log = options.log ?? (line => console.error(line));
  const target = options.target ?? process;
  const describe = (error: unknown) =>
    (error instanceof Error
      ? (error.stack ?? error.message)
      : String(error)
    ).slice(0, 2000);
  const onRejection = (reason: unknown) => {
    log(
      JSON.stringify({ event: "unhandled_rejection", error: describe(reason) })
    );
    reportError(reason, { kind: "background" });
  };
  let fatal = false;
  const onException = (error: unknown) => {
    log(
      JSON.stringify({ event: "uncaught_exception", error: describe(error) })
    );
    reportError(error, { kind: "fatal" });
    if (fatal) return;
    fatal = true;
    options.onFatal("uncaughtException");
  };
  target.on("unhandledRejection", onRejection);
  target.on("uncaughtException", onException);
  return {
    dispose: () => {
      target.off("unhandledRejection", onRejection);
      target.off("uncaughtException", onException);
    },
  };
}
