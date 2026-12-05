import * as Sentry from "@sentry/node";
import { currentTenant } from "../tenancy";

/**
 * Error monitoring. With SENTRY_DSN set, an error nobody handled is sent to Sentry with the company
 * and request it happened in, and Sentry raises the alert. Without it, everything here does nothing
 * and the structured log lines remain the only record.
 *
 * What is sent: the error and its stack, the route, the company ID, the request ID and the signed-in
 * user's numeric ID. Not sent: request bodies, cookies, headers, query strings, names or email
 * addresses.
 *
 * Response times: a sample of API requests (1 in 20 unless SENTRY_TRACES_SAMPLE_RATE says otherwise;
 * 0 turns it off) is also sent as a timing: the method, the route or procedure name, the status, how
 * long it took and the company. Nothing else about the request. The library's own tracing of
 * requests, database queries and outbound calls stays off, so no query text or address is collected.
 */
export type MonitoringSettings = {
  dsn: string;
  /** The host errors are posted to; the browser policy has to allow it. */
  ingestOrigin: string;
  environment: string;
  release?: string;
  /** Share of requests and page loads whose timing is sent, 0 to 1. */
  tracesSampleRate: number;
};

export const DEFAULT_TRACES_SAMPLE_RATE = 0.05;
/** A number from 0 to 1; anything else falls back to the default. */
export function tracesSampleRate(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  if (!raw) return DEFAULT_TRACES_SAMPLE_RATE;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : DEFAULT_TRACES_SAMPLE_RATE;
}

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
    tracesSampleRate: tracesSampleRate(env),
  };
}

let started = false;
let timing = false;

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
    // Only the timings reportTiming builds by hand: no integration here creates spans of its own.
    tracesSampleRate: settings.tracesSampleRate,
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
    // A timing carries what reportTiming set and the library's own bookkeeping, nothing else.
    beforeSendSpan(span) {
      const kept = span.attributes ?? {};
      for (const key of Object.keys(kept))
        if (
          !key.startsWith("sentry.") &&
          key !== "company" &&
          key !== "http.response.status_code"
        )
          delete kept[key];
      return span;
    },
  });
  started = true;
  timing = settings.tracesSampleRate > 0;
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

/**
 * A name for a request path that is the same for every job, file and person: numbers and long
 * identifiers become ":id". Procedure names (/api/trpc/projects.list) pass through unchanged.
 */
export function routeName(path: string): string {
  return path
    .split(/[?#]/)[0]
    .split("/")
    .map(part =>
      /^\d+$/.test(part) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part) ||
      (part.length >= 16 && /^[A-Za-z0-9_-]+$/.test(part) && /\d/.test(part))
        ? ":id"
        : part
    )
    .join("/")
    .slice(0, 160);
}

export type RequestTiming = {
  method: string;
  /** The request path, without a query string. */
  path: string;
  status: number;
  ms: number;
  company?: string;
};

/**
 * Send how long one finished request took. The sampling is the library's: most calls send nothing.
 * Does nothing until monitoring has started with a sample rate above 0.
 */
export function reportTiming(request: RequestTiming) {
  if (!started || !timing) return;
  try {
    const end = Date.now() / 1000;
    const span = Sentry.startInactiveSpan({
      name: `${request.method} ${routeName(request.path)}`,
      op: "http.server",
      startTime: end - Math.max(0, request.ms) / 1000,
      forceTransaction: true,
      attributes: {
        "http.response.status_code": request.status,
        ...(request.company ? { company: request.company } : {}),
      },
    });
    span.setStatus({ code: request.status >= 500 ? 2 : 1 });
    span.end(end);
  } catch {
    // Monitoring must never be the reason a request fails.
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
  timing = false;
  await Sentry.close(500);
}
