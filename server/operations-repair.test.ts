import { describe, it, expect } from "vitest";
import { isPublicAddress, validateWebhookUrl } from "./webhooks/target";
import { localStorageScope } from "./security/localStorageScope";
describe("outbound webhook policy", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
    "100.64.0.1",
    "224.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
  ])("rejects %s", address => expect(isPublicAddress(address)).toBe(false));
  it("allows public IPv4", () => expect(isPublicAddress("8.8.8.8")).toBe(true));
  it.each([
    "http://example.com",
    "https://user:pass@example.com",
    "https://localhost",
    "https://127.1",
    "https://[::1]",
    "https://example.com:8443",
  ])("rejects URL %s", url => expect(() => validateWebhookUrl(url)).toThrow());
  it("accepts a public HTTPS hostname", () =>
    expect(validateWebhookUrl("https://example.com/hook").hostname).toBe(
      "example.com"
    ));
});
describe("local storage authorization routing", () => {
  it.each(["drawings/42/a.pdf", "documents/42/2/a.pdf", "receipts/42/a.jpg"])(
    "maps %s to its owning project",
    key => expect(localStorageScope(key)).toEqual({ projectId: 42 })
  );
  it("preserves authenticated company logos", () =>
    expect(localStorageScope("company/logo_123.png")).toBe("company"));
  it.each([
    "unknown/42/a",
    "projects/42/model-imports/a.ifc",
    "drawings/0/a",
    "documents/42/../a",
    "company/secret",
  ])("denies %s", key => expect(localStorageScope(key)).toBe(null));
});
