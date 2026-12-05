/**
 * Browser error reporting. Does nothing unless the server says monitoring is on (SENTRY_DSN). The
 * reporting library is fetched after the page is up, so it adds nothing to the first load; errors that
 * happen before it arrives are held and sent once it has.
 *
 * Sent: the error and its stack, the page path, the company ID. Not sent: query strings, typed input,
 * request or response bodies, names or email addresses. No session recording.
 *
 * Page speed: for a sample of page loads (the server sets the share; 0 turns it off) one timing is
 * sent: which screen (the path, with job and record numbers replaced by ":id"), how long the server
 * took to answer, and how long until the page had loaded and drawn its main content. The library's
 * own tracing of requests and clicks stays off, so no request address or input is collected.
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

/** The screen, the same for every job and record: numbers and long identifiers become ":id". */
export const screenName = (path: string) =>
  withoutQuery(path)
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

export type PageTiming = {
  screen: string;
  /** Milliseconds from the start of the navigation. */
  ttfb: number;
  domReady: number;
  loaded: number;
  /** When the largest thing on screen was drawn; absent where the browser does not report it. */
  largestPaint?: number;
};

/** Reads this page load's timing from the browser, or null before the page has finished loading. */
export function readPageTiming(largestPaint?: number): PageTiming | null {
  const nav = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  if (!nav || !nav.loadEventEnd) return null;
  return {
    screen: screenName(window.location.pathname),
    ttfb: Math.round(nav.responseStart),
    domReady: Math.round(nav.domContentLoadedEventEnd),
    loaded: Math.round(nav.loadEventEnd),
    ...(largestPaint ? { largestPaint: Math.round(largestPaint) } : {}),
  };
}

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

  const rate = Math.min(1, Math.max(0, config.tracesSampleRate ?? 0));
  // The largest paint is reported as it happens, so listening starts now, before the library arrives.
  let largestPaint: number | undefined;
  let paints: PerformanceObserver | undefined;
  if (rate > 0)
    try {
      paints = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) largestPaint = entry.startTime;
      });
      paints.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // This browser does not report it; the other timings are still sent.
    }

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
        // Only the one page-load timing built below: browser tracing is not installed.
        tracesSampleRate: rate,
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
        // A timing carries the four numbers set below and the library's own bookkeeping, nothing else.
        beforeSendSpan(span) {
          const kept = span.attributes ?? {};
          for (const key of Object.keys(kept))
            if (!key.startsWith("sentry.") && !key.startsWith("page."))
              delete kept[key];
          return span;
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
      if (rate > 0) {
        const send = () => {
          paints?.disconnect();
          const timing = readPageTiming(largestPaint);
          if (!timing) return;
          const origin = performance.timeOrigin / 1000;
          const end = Math.max(timing.loaded, timing.largestPaint ?? 0);
          const span = Sentry.startInactiveSpan({
            name: timing.screen,
            op: "pageload",
            startTime: origin,
            forceTransaction: true,
            attributes: {
              "page.ttfb_ms": timing.ttfb,
              "page.dom_ready_ms": timing.domReady,
              "page.loaded_ms": timing.loaded,
              ...(timing.largestPaint
                ? { "page.largest_paint_ms": timing.largestPaint }
                : {}),
            },
          });
          span.end(origin + end / 1000);
        };
        // Once per page load, after the page has settled.
        if (document.readyState === "complete") setTimeout(send, 3000);
        else
          window.addEventListener("load", () => setTimeout(send, 3000), {
            once: true,
          });
      }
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
