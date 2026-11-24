import express from "express";
import { createHash } from "node:crypto";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import {
  CSP_REPORT_PATH,
  fullPolicy,
  inlineScriptHashes,
  registerContentSecurityPolicy,
} from "./csp";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
});
const html = `<html><head><script>window.theme="dark"</script><script type="module" src="/assets/index-a.js"></script><script src="/api/platform/config.js"></script></head></html>`;

async function serve(reportOnly?: boolean) {
  const logs: any[] = [];
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  const { policy } = registerContentSecurityPolicy(app, {
    indexHtml: html,
    reportOnly,
    log: line => logs.push(JSON.parse(line)),
  });
  app.get("/api/thing", (_req, res) => void res.json({}));
  app.get("*", (_req, res) => void res.send("page"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  cleanup.push(() => server.close());
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    logs,
    policy,
  };
}
const report = (url: string, body: unknown, type = "application/csp-report") =>
  fetch(url + CSP_REPORT_PATH, {
    method: "POST",
    headers: { "Content-Type": type },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("content security policy", () => {
  it("hashes only inline scripts", () => {
    expect(inlineScriptHashes(html)).toEqual([
      `'sha256-${createHash("sha256").update('window.theme="dark"').digest("base64")}'`,
    ]);
    expect(fullPolicy(["'sha256-x'"], "/r")).toContain(
      "script-src 'self' 'wasm-unsafe-eval' blob: 'sha256-x'"
    );
  });

  it("is enforced on pages, allows no outside host, and is not sent on API answers", async () => {
    const { url, policy } = await serve();
    const page = await fetch(url + "/jobs/1/model");
    expect(page.headers.get("content-security-policy")).toBe(policy);
    expect(page.headers.get("content-security-policy-report-only")).toBeNull();
    expect(policy).not.toMatch(/https?:/);
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain(`report-uri ${CSP_REPORT_PATH}`);
    expect(
      (await fetch(url + "/api/thing")).headers.get("content-security-policy")
    ).toBeNull();
  });

  it("can be switched back to reporting without blocking", async () => {
    const { url, policy } = await serve(true);
    const page = await fetch(url + "/");
    expect(page.headers.get("content-security-policy-report-only")).toBe(
      policy
    );
    expect(page.headers.get("content-security-policy")).toBeNull();
  });

  it("logs each distinct violation once, without paths, queries or record numbers", async () => {
    const { url, logs } = await serve();
    const body = {
      "csp-report": {
        "effective-directive": "script-src-elem",
        "blocked-uri": "https://cdn.example.com/lib.js?token=abc",
        "document-uri": "https://app.example.com/jobs/330001/model?x=1",
      },
    };
    expect((await report(url, body)).status).toBe(204);
    await report(url, body);
    await report(
      url,
      [
        {
          type: "csp-violation",
          body: {
            effectiveDirective: "img-src",
            blockedURL: "inline",
            documentURL: "https://app.example.com/",
          },
        },
      ],
      "application/reports+json"
    );
    expect(logs).toEqual([
      {
        event: "csp_violation",
        directive: "script-src-elem",
        blocked: "https://cdn.example.com",
        page: "/jobs/:n/model",
      },
      {
        event: "csp_violation",
        directive: "img-src",
        blocked: "inline",
        page: "/",
      },
    ]);
  });

  it("ignores junk and oversized bodies and stops logging after 200 distinct violations", async () => {
    const { url, logs } = await serve();
    expect((await report(url, "not json")).status).toBe(204);
    expect((await report(url, { "csp-report": {} })).status).toBe(204);
    expect((await report(url, "x".repeat(20_000))).status).toBe(413);
    for (let i = 0; i < 230; i++)
      await report(url, {
        "csp-report": {
          "effective-directive": "img-src",
          "blocked-uri": `https://host${i}.example.com/a.png`,
        },
      });
    expect(logs).toHaveLength(200);
  });
});
