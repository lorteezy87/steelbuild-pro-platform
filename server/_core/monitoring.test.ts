import { afterEach, describe, expect, it, vi } from "vitest";
import { fullPolicy } from "./csp";
import { createTransport } from "@sentry/node";
import {
  flushMonitoring,
  initMonitoring,
  monitoringSettings,
  reportError,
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
});
