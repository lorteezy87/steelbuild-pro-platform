/**
 * Browser error reporting. Does nothing unless the server says monitoring is on (SENTRY_DSN). The
 * reporting library is fetched after the page is up, so it adds nothing to the first load; errors that
 * happen before it arrives are held and sent once it has.
 *
 * Sent: the error and its stack, the page path, the company ID. Not sent: query strings, typed input,
 * request or response bodies, names or email addresses. No session recording, no performance tracing.
 */
type Tags = Record<string, string>;
type Capture = (error: unknown, tags?: Tags) => void;

const HELD_MAX = 20;
const held: [unknown, Tags | undefined][] = [];
let capture: Capture | null = null;
let wanted = false;

/** Report an error the app caught itself (for example in the error boundary). */
export function reportClientError(error: unknown, tags?: Tags) {
  if (!wanted) return;
  if (capture) capture(error, tags);
  else if (held.length < HELD_MAX) held.push([error, tags]);
}

const withoutQuery = (url: string) => url.split(/[?#]/)[0];

export function startMonitoring() {
  const config = window.__MANUS_CONFIG__?.monitoring;
  if (!config?.dsn || wanted) return;
  wanted = true;

  const onError = (event: ErrorEvent) =>
    reportClientError(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) =>
    reportClientError(event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  const load = async () => {
    try {
      const Sentry = await import("@sentry/react");
      Sentry.init({
        dsn: config.dsn,
        environment: config.environment,
        release: config.release,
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
        // Breadcrumbs record request addresses and console output, which can carry job data. Leave them out.
        integrations: defaults =>
          defaults.filter(integration => integration.name !== "Breadcrumbs"),
        ignoreErrors: [
          // The browser's own noise, and a tab left open across a deploy (handled by the stale-build reload).
          "ResizeObserver loop",
          /Failed to fetch dynamically imported module/i,
          /Importing a module script failed/i,
        ],
        initialScope: {
          tags: {
            side: "browser",
            ...(config.company ? { company: config.company } : {}),
          },
        },
        beforeSend(event) {
          if (event.request?.url)
            event.request = { url: withoutQuery(event.request.url) };
          delete event.user;
          return event;
        },
      });
      // The library now listens for uncaught errors itself.
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      capture = (error, tags) =>
        Sentry.captureException(
          error instanceof Error
            ? error
            : new Error(String(error).slice(0, 500)),
          tags ? { tags } : undefined
        );
      for (const [error, tags] of held.splice(0)) capture(error, tags);
    } catch {
      // The reporting library did not load (offline, blocked). The app carries on without it.
      held.length = 0;
    }
  };
  const idle = (
    window as Window & {
      requestIdleCallback?: (
        run: () => void,
        options?: { timeout: number }
      ) => void;
    }
  ).requestIdleCallback;
  if (idle) idle(() => void load(), { timeout: 5000 });
  else setTimeout(() => void load(), 2000);
}
