import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { registerSecurityHeaders } from "./securityHeaders";

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach(fn => fn()));

async function serve() {
  const app = express();
  registerSecurityHeaders(app);
  app.get("/api/thing", (_req, res) => void res.json({}));
  app.get("*", (_req, res) => void res.send("page"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  cleanup.push(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("security headers on every response", () => {
  it("sets type, referrer and framing rules on pages and API answers alike", async () => {
    const url = await serve();
    for (const path of ["/", "/api/thing", "/jobs/7/daily"]) {
      const res = await fetch(url + path);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe(
        "strict-origin-when-cross-origin"
      );
      expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    }
  });

  it("sends Strict-Transport-Security only when the request came over HTTPS", async () => {
    const url = await serve();
    expect(
      (await fetch(url)).headers.get("strict-transport-security")
    ).toBeNull();
    const secure = await fetch(url, {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(secure.headers.get("strict-transport-security")).toBe(
      "max-age=31536000"
    );
    const chained = await fetch(url, {
      headers: { "x-forwarded-proto": "https, http" },
    });
    expect(chained.headers.get("strict-transport-security")).toBe(
      "max-age=31536000"
    );
  });
});
