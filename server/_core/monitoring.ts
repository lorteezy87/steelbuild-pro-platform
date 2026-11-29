import * as Sentry from "@sentry/node";
import { currentTenant } from "../tenancy";

/**
 * Error monitoring. With SENTRY_DSN set, an error nobody handled is sent to Sentry with the company
 * and request it happened in, and Sentry raises the alert. Without it, everything here does nothing
 * and the structured log lines remain the only record.
 *
 * What is sent: the error and its stack, the route, the company ID, the request ID and the signed-in
 * user's numeric ID. Not sent: request bodies, cookies, headers, query strings, names or email
 * addresses. Only errors are sent; performance tracing is off.
 */
export type MonitoringSettings = {
  dsn: string;
  /** The host errors are posted to; the browser policy has to allow it. */
  ingestOrigin: string;
  environment: string;
  release?: string;
};

/** The settings, or null when monitoring is off or the DSN is not a usable https Sentry address. */
export function monitoringSettings(
  env: NodeJS.ProcessEnv = process.env
): MonitoringSettings | null {
  const raw = env.SENTRY_DSN?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    !url.username ||
    !/^\/\d+$/.test(url.pathname)
  )
    return null;
  return {
    dsn: raw,
    ingestOrigin: url.origin,
    environment:
      env.SENTRY_ENVIRONMENT?.trim().slice(0, 64) ||
      (env.NODE_ENV === "production" ? "production" : "development"),
    release:
      (env.SENTRY_RELEASE ?? env.RAILWAY_DEPLOYMENT_ID)?.trim().slice(0, 64) ||
      undefined,
  };
}

let started = false;

export function initMonitoring(
  env: NodeJS.ProcessEnv = process.env,
  /** Tests pass their own transport to see what would be sent. */
  transport?: Sentry.NodeOptions["transport"]
) {
  const settings = monitoringSettings(env);
  if (!settings) {
    if (env.SENTRY_DSN?.trim())
      console.warn(
        JSON.stringify({
          event: "monitoring_disabled",
          reason: "SENTRY_DSN is not a valid https DSN",
        })
      );
    return false;
  }
  Sentry.initWithoutDefaultIntegrations({
    dsn: settings.dsn,
    environment: settings.environment,
    release: settings.release,
    // Everything the library could collect by itself is switched off; see the note at the top.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    tracesSampleRate: 0,
    ...(transport ? { transport } : {}),
    maxBreadcrumbs: 0,
    integrations: [Sentry.linkedErrorsIntegration()],
    beforeSend(event) {
      // Nothing about the request beyond what reportError attached on purpose.
      delete event.request;
      delete event.server_name;
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
  });
  started = true;
  console.log(
    JSON.stringify({
      event: "monitoring_enabled",
      environment: settings.environment,
    })
  );
  return true;
}

export type ErrorContext = {
  /** Where it was caught: request, procedure, background, fatal. */
  kind: "request" | "procedure" | "background" | "fatal";
  requestId?: string;
  method?: string;
  /** Route or procedure path, never a query string. */
  route?: string;
  userId?: number | string;
  /** Defaults to the company the current request or job is running for. */
  company?: string;
};

/** Send one error. Safe to call anywhere; does nothing until initMonitoring has run with a DSN. */
export function reportError(error: unknown, context: ErrorContext) {
  if (!started) return;
  try {
    const company = context.company ?? currentTenant()?.id;
    Sentry.captureException(
      error instanceof Error ? error : new Error(String(error).slice(0, 500)),
      {
        tags: {
          kind: context.kind,
          ...(company ? { company } : {}),
          ...(context.requestId ? { request_id: context.requestId } : {}),
          ...(context.method ? { method: context.method } : {}),
          ...(context.route ? { route: context.route.slice(0, 160) } : {}),
        },
        ...(context.userId != null
          ? { user: { id: String(context.userId) } }
          : {}),
        level: context.kind === "fatal" ? "fatal" : "error",
      }
    );
  } catch {
    // Monitoring must never be the reason a request or a shutdown fails.
  }
}

/** Give queued events a moment to leave before the process exits. */
export async function flushMonitoring(timeoutMs = 2000) {
  if (!started) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    // best effort
  }
}

/** For tests. */
export async function stopMonitoring() {
  if (!started) return;
  started = false;
  await Sentry.close(500);
}
