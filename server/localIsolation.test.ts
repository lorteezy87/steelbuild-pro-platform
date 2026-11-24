import { afterEach, expect, it, vi } from "vitest";
import { ENV } from "./_core/env";
import { publicPlatformConfig } from "./_core/publicConfig";
afterEach(() => vi.unstubAllEnvs());
it("local mode cannot expose or use hosted service credentials", () => {
  vi.stubEnv("LOCAL_MODE", "true");
  vi.stubEnv("MANUS_API_URL", "https://must-not-call.example");
  vi.stubEnv("MANUS_API_KEY", "private-test");
  vi.stubEnv("MANUS_OAUTH_API_URL", "https://must-not-call.example");
  expect(ENV.forgeApiUrl).toBe("");
  expect(ENV.forgeApiKey).toBe("");
  expect(ENV.oAuthServerUrl).toBe("");
  expect(
    publicPlatformConfig({
      LOCAL_MODE: "true",
      MANUS_API_URL: "https://must-not-call.example",
      MANUS_API_BROWSER_KEY: "old-browser-key",
      MANUS_OAUTH_PORTAL_URL: "https://must-not-call.example",
    })
  ).toMatchObject({
    localMode: true,
    apiUrl: "",
    apiBrowserKey: "",
    oauthPortalUrl: "",
  });
});
