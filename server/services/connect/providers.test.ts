import { describe, expect, it } from "vitest";
import {
  microsoftTestBase,
  providerConfig,
  providerTestBase,
} from "./providers";

const env = (values: Record<string, string>) => values as NodeJS.ProcessEnv;
const base = {
  MICROSOFT_CLIENT_ID: "id",
  MICROSOFT_CLIENT_SECRET: "secret",
  PLATFORM_HOST: "start.example.test",
};

describe("outside service settings", () => {
  it("is not offered without both the client ID and the secret", () => {
    expect(providerConfig("microsoft", env({}))).toBeNull();
    expect(
      providerConfig(
        "microsoft",
        env({ MICROSOFT_CLIENT_ID: "id", PLATFORM_HOST: "x.test" })
      )
    ).toBeNull();
  });

  it("uses Microsoft's own addresses and this server's callback", () => {
    const config = providerConfig("microsoft", env(base))!;
    expect(config.authorizeUrl).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
    );
    expect(config.tokenUrl).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/token"
    );
    expect(config.redirectUri).toBe(
      "https://start.example.test/api/integrations/microsoft/callback"
    );
    expect(config.scopes).not.toContain("Mail.Send");
    expect(config.scopes).not.toContain("Files.ReadWrite");
    expect(config.scopes).not.toContain("Mail.ReadWrite");
  });

  it("refuses a callback address that is not https", () => {
    expect(
      providerConfig(
        "microsoft",
        env({ ...base, MICROSOFT_REDIRECT_URI: "http://evil.example/callback" })
      )
    ).toBeNull();
  });

  it("never sends a hosted server's sign-ins to a stand-in", () => {
    for (const extra of [
      { MICROSOFT_TEST_BASE: "http://127.0.0.1:4010" },
      { MICROSOFT_TEST_BASE: "http://127.0.0.1:4010", LOCAL_MODE: "false" },
      { MICROSOFT_TEST_BASE: "https://evil.example", LOCAL_MODE: "true" },
      { MICROSOFT_TEST_BASE: "http://evil.example", LOCAL_MODE: "true" },
      {
        MICROSOFT_TEST_BASE: "http://127.0.0.1.evil.example",
        LOCAL_MODE: "true",
      },
      { MICROSOFT_TEST_BASE: "http://u:p@127.0.0.1:4010", LOCAL_MODE: "true" },
    ]) {
      expect(microsoftTestBase(env(extra))).toBeNull();
      expect(
        providerConfig("microsoft", env({ ...base, ...extra }))!.tokenUrl
      ).toBe("https://login.microsoftonline.com/common/oauth2/v2.0/token");
    }
    expect(
      microsoftTestBase(
        env({
          MICROSOFT_TEST_BASE: "http://127.0.0.1:4010/",
          LOCAL_MODE: "true",
        })
      )
    ).toBe("http://127.0.0.1:4010");
  });

  it("asks Google only for a calendar of the app's own", () => {
    const config = providerConfig(
      "google",
      env({
        GOOGLE_CLIENT_ID: "id",
        GOOGLE_CLIENT_SECRET: "secret",
        PLATFORM_HOST: "start.example.test",
      })
    )!;
    expect(config.authorizeUrl).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(config.tokenUrl).toBe("https://oauth2.googleapis.com/token");
    expect(config.redirectUri).toBe(
      "https://start.example.test/api/integrations/google/callback"
    );
    expect(config.scopes).toEqual([
      "openid",
      "email",
      "https://www.googleapis.com/auth/calendar.app.created",
    ]);
    // One service's settings never switch another on.
    expect(providerConfig("google", env(base))).toBeNull();
    expect(
      providerTestBase(
        "google",
        env({ GOOGLE_TEST_BASE: "http://127.0.0.1:4010" })
      )
    ).toBeNull();
  });
});
