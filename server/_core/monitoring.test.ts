import { afterEach, describe, expect, it, vi } from "vitest";
import { fullPolicy } from "./csp";
import { createTransport } from "@sentry/node";
import {
  flushMonitoring,
  initMonitoring,
  monitoringSettings,
  reportError,
  reportTiming,
  routeName,
  tracesSampleRate,
  stopMonitoring,
} from "./monitoring";
import { publicMonitoringConfig, publicPlatformScript } from "./publicConfig";

const DSN = "https://abc123@o42.ingest.us.sentry.io/4501";

afterEach(() => vi.unstubAllEnvs());

describe("error monitoring settings", () => {
  it("is off without a DSN and refuses anything that is not an https DSN", () => {
    expect(monitoringSettings({})).toBeNull();
    for (const bad of [
      "not a url",
      "http://abc@o42.ingest.sentry.io/1",
      "https://o42.ingest.sentry.io/1",
      "https://abc@o42.ingest.sentry.io/project",
    ])
      expect(monitoringSettings({ SENTRY_DSN: bad })).toBeNull();
  });

  it("reads the ingest host, environment and release", () => {
    expect(
      monitoringSettings({
        SENTRY_DSN: ` ${DSN} `,
        NODE_ENV: "production",
        RAILWAY_DEPLOYMENT_ID: "dep-1",
      })
    ).toEqual({
      dsn: DSN,
      ingestOrigin: "https://o42.ingest.us.sentry.io",
      environment: "production",
      release: "dep-1",
      tracesSampleRate: 0.05,
    });
    expect(
      monitoringSettings({ SENTRY_DSN: DSN, SENTRY_ENVIRONMENT: "pilot" })
        ?.environment
    ).toBe("pilot");
  });

  it("does nothing, and does not throw, when it was never started", () => {
    expect(() =>
      reportError(new Error("x"), { kind: "request", route: "/api/x" })
    ).not.toThrow();
    expect(() => reportError("text", { kind: "background" })).not.toThrow();
  });

  it("lets the page post to the ingest host and nowhere else", () => {
    const off = fullPolicy([], "/r");
    expect(off).toContain("connect-src 'self' data: blob:;");
    const on = fullPolicy([], "/r", ["https://o42.ingest.us.sentry.io"]);
    expect(on).toContain(
      "connect-src 'self' data: blob: https://o42.ingest.us.sentry.io;"
    );
    expect(on.match(/https:\/\//g)).toHaveLength(1);
  });

  it("gives the browser the DSN only when monitoring is on, and nothing secret", () => {
    expect(publicMonitoringConfig({})).toBeUndefined();
    expect(publicPlatformScript({}, {})).not.toContain("monitoring");
    const script = publicPlatformScript(
      { SESSION_SECRET: "do-not-leak-this-session-secret" },
      { SENTRY_DSN: DSN, SENTRY_AUTH_TOKEN: "sntrys_do_not_leak" }
    );
    expect(script).toContain(DSN);
    expect(script).not.toContain("do-not-leak");
    expect(script).not.toContain("sntrys_");
  });

  it("sends the error with its company and request, and nothing about the person", async () => {
    const sent: string[] = [];
    const started = initMonitoring(
      { SENTRY_DSN: DSN, NODE_ENV: "production" },
      options =>
        createTransport(options, async request => {
          sent.push(String(request.body));
          return { statusCode: 200 };
        })
    );
    expect(started).toBe(true);
    try {
      reportError(new Error("pay application total mismatch"), {
        kind: "procedure",
        route: "sov.savePayApp",
        requestId: "req-123",
        userId: 7,
        company: "acme",
      });
      await flushMonitoring();
      expect(sent).toHaveLength(1);
      const event = sent[0]
        .split("\n")
        .map(line => JSON.parse(line))
        .find(part => part.exception);
      expect(event.exception.values[0].value).toBe(
        "pay application total mismatch"
      );
      expect(event.tags).toMatchObject({
        kind: "procedure",
        company: "acme",
        request_id: "req-123",
        route: "sov.savePayApp",
      });
      expect(event.user).toEqual({ id: "7" });
      expect(event.request).toBeUndefined();
      expect(event.server_name).toBeUndefined();
      expect(event.breadcrumbs ?? []).toHaveLength(0);
    } finally {
      await stopMonitoring();
    }
  });

  it("sends a sampled request timing with the route, status and company, and nothing else", async () => {
    const sent: string[] = [];
    initMonitoring(
      {
        SENTRY_DSN: DSN,
        NODE_ENV: "production",
        SENTRY_TRACES_SAMPLE_RATE: "1",
      },
      options =>
        createTransport(options, async request => {
          sent.push(String(request.body));
          return { statusCode: 200 };
        })
    );
    try {
      reportTiming({
        method: "GET",
        path: "/api/files/4821/3f2a9c1e-77aa-4b1c-9d2e-000000000000",
        status: 200,
        ms: 840,
        company: "acme",
      });
      await flushMonitoring();
      // Timings travel as span items; one request is one item.
      const items = sent
        .flatMap(body => body.split("\n"))
        .map(line => JSON.parse(line))
        .flatMap(part => (Array.isArray(part.items) ? part.items : []));
      expect(items).toHaveLength(1);
      const event = items[0];
      expect(event.name).toBe("GET /api/files/:id/:id");
      const took = event.end_timestamp - event.start_timestamp;
      expect(took).toBeGreaterThan(0.83);
      expect(took).toBeLessThan(0.85);
      expect(event.attributes["sentry.op"].value).toBe("http.server");
      expect(event.attributes.company.value).toBe("acme");
      expect(event.attributes["http.response.status_code"].value).toBe(200);
      // Nothing rides along: every attribute is one this code set or the library's own bookkeeping.
      expect(
        Object.keys(event.attributes).filter(
          key =>
            !key.startsWith("sentry.") &&
            !["company", "http.response.status_code"].includes(key)
        )
      ).toEqual([]);
      expect(JSON.stringify(event)).not.toMatch(/server\.address|user\.|url\./);
      expect(JSON.stringify(event)).not.toContain("4821");
    } finally {
      await stopMonitoring();
    }
  });

  it("sends no timings when the sample rate is 0, and errors still go", async () => {
    const sent: string[] = [];
    initMonitoring(
      { SENTRY_DSN: DSN, SENTRY_TRACES_SAMPLE_RATE: "0" },
      options =>
        createTransport(options, async request => {
          sent.push(String(request.body));
          return { statusCode: 200 };
        })
    );
    try {
      reportTiming({
        method: "GET",
        path: "/api/trpc/projects.list",
        status: 200,
        ms: 20,
      });
      reportError(new Error("still reported"), { kind: "request" });
      await flushMonitoring();
      const parts = sent.flatMap(b => b.split("\n")).map(l => JSON.parse(l));
      expect(parts.some(p => Array.isArray(p.items))).toBe(false);
      expect(parts.some(p => p.exception)).toBe(true);
    } finally {
      await stopMonitoring();
    }
  });

  it("samples 1 in 20 by default and ignores a rate that is not 0 to 1", () => {
    expect(tracesSampleRate({})).toBe(0.05);
    expect(tracesSampleRate({ SENTRY_TRACES_SAMPLE_RATE: "0" })).toBe(0);
    expect(tracesSampleRate({ SENTRY_TRACES_SAMPLE_RATE: "0.2" })).toBe(0.2);
    for (const bad of ["5", "-1", "lots", "NaN"])
      expect(tracesSampleRate({ SENTRY_TRACES_SAMPLE_RATE: bad })).toBe(0.05);
  });

  it("names routes the same for every record", () => {
    expect(routeName("/api/trpc/projects.list,crew.week")).toBe(
      "/api/trpc/projects.list,crew.week"
    );
    expect(routeName("/api/jobs/330001/drawings/17?x=1")).toBe(
      "/api/jobs/:id/drawings/:id"
    );
    expect(routeName("/api/share/Zx81kQp0aLm3nB7vT2yR")).toBe("/api/share/:id");
  });
});
