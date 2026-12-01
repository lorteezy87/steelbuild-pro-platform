import type { Request } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientAddress } from "./routes";

const req = (headers: Record<string, string>) =>
  ({ headers, socket: { remoteAddress: "100.64.0.9" } }) as unknown as Request;

afterEach(() => vi.unstubAllEnvs());

describe("caller address behind the hosting proxy", () => {
  it("uses the socket address unless the proxy is trusted", () => {
    expect(clientAddress(req({ "x-real-ip": "203.0.113.7" }))).toBe(
      "100.64.0.9"
    );
  });

  it("prefers X-Real-IP, which the edge overwrites", () => {
    vi.stubEnv("PLATFORM_TRUST_PROXY", "true");
    expect(
      clientAddress(
        req({
          "x-real-ip": "203.0.113.7",
          "x-forwarded-for": "1.2.3.4, 100.64.0.2",
        })
      )
    ).toBe("203.0.113.7");
  });

  it("falls back to the last forwarded entry, never a caller-written one", () => {
    vi.stubEnv("PLATFORM_TRUST_PROXY", "true");
    expect(
      clientAddress(req({ "x-forwarded-for": "1.2.3.4, 198.51.100.5" }))
    ).toBe("198.51.100.5");
  });

  it("ignores a header that is not an address", () => {
    vi.stubEnv("PLATFORM_TRUST_PROXY", "true");
    expect(clientAddress(req({ "x-real-ip": "<script>" }))).toBe("100.64.0.9");
  });
});
