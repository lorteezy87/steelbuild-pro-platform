import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runWithTenant, validateTenants, type Tenant } from "../tenancy";
import {
  OIDC_TX_COOKIE,
  OidcStateError,
  beginOidcLogin,
  completeOidcLogin,
  oidcConfig,
  oidcEnabled,
  oidcOpenId,
  resetOidcDiscovery,
} from "./oidc";

const ISSUER = "https://login.example.test";
const CLIENT_ID = "client-alpha";
const HOST = "alpha.example.test";
const tenant: Tenant = {
  id: "alpha",
  hosts: [HOST],
  databaseUrl: "mysql://alpha_app:pw@127.0.0.1:3306/alpha",
  storageRoot: "/srv/private/alpha",
  env: {
    APP_ID: "steelbuild-alpha",
    SESSION_SECRET: "s".repeat(40),
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: CLIENT_ID,
    OIDC_CLIENT_SECRET: "provider-secret",
  },
};

let privateKey: CryptoKey;
let jwk: Record<string, unknown>;
beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetOidcDiscovery();
});

type Claims = Record<string, unknown>;
const idToken = (claims: Claims, key: CryptoKey | Uint8Array = privateKey) =>
  new SignJWT(claims)
    .setProtectedHeader(
      key instanceof Uint8Array ? { alg: "HS256" } : { alg: "RS256", kid: "k1" }
    )
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key);

/** A stand-in provider. `token` builds the token response from the form the app posted. */
function provider(
  token: (form: URLSearchParams) => Promise<Claims> | Claims,
  overrides: Claims = {}
) {
  const calls: { url: string; body?: URLSearchParams }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(
        input instanceof Request ? input.url : (input as string | URL)
      );
      const body =
        init?.body instanceof URLSearchParams ? init.body : undefined;
      calls.push({ url, body });
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (url === `${ISSUER}/.well-known/openid-configuration`)
        return json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/oauth2/authorize`,
          token_endpoint: `${ISSUER}/oauth2/token`,
          userinfo_endpoint: `${ISSUER}/oauth2/userinfo`,
          jwks_uri: `${ISSUER}/oauth2/jwks`,
          code_challenge_methods_supported: ["S256"],
          ...overrides,
        });
      if (url === `${ISSUER}/oauth2/jwks`) return json({ keys: [jwk] });
      if (url === `${ISSUER}/oauth2/token`) return json(await token(body!));
      if (url === `${ISSUER}/oauth2/userinfo`)
        return json({ sub: "user_1", email: "from-userinfo@example.test" });
      return json({ error: "not_found" }, 404);
    })
  );
  return calls;
}

function fakeRes() {
  const cookies = new Map<string, string>();
  const cleared: string[] = [];
  return {
    cookies,
    cleared,
    cookie(name: string, value: string) {
      cookies.set(name, value);
    },
    clearCookie(name: string) {
      cleared.push(name);
    },
  };
}
const req = (query: Claims = {}, cookie = "", host = HOST) =>
  ({ headers: { host, cookie }, query }) as never;

/** Runs a full login start and returns what the callback needs. */
async function started() {
  const res = fakeRes();
  const url = new URL(await beginOidcLogin(req(), res as never));
  const cookie = `${OIDC_TX_COOKIE}=${res.cookies.get(OIDC_TX_COOKIE)}`;
  return { url, cookie, state: url.searchParams.get("state")! };
}
const shared = <T>(fn: () => T) => {
  vi.stubEnv("SHARED_HOSTING", "true");
  return runWithTenant(tenant, fn);
};

describe("standards-based sign-in configuration", () => {
  it("is off outside shared hosting and when no issuer is set", () => {
    expect(oidcConfig()).toBeNull();
    expect(oidcConfig({})).toBeNull();
    expect(oidcEnabled()).toBe(false);
  });
  it("reads the company's provider and requires HTTPS and both credentials", () => {
    shared(() => {
      expect(oidcConfig()).toEqual({
        issuer: ISSUER,
        clientId: CLIENT_ID,
        clientSecret: "provider-secret",
      });
      expect(oidcEnabled()).toBe(true);
    });
    expect(() =>
      oidcConfig({ OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "x" })
    ).toThrow("OIDC_CLIENT_ID and OIDC_CLIENT_SECRET");
    expect(() =>
      oidcConfig({
        OIDC_ISSUER: "http://login.example.test",
        OIDC_CLIENT_ID: "x",
        OIDC_CLIENT_SECRET: "y",
      })
    ).toThrow("https");
  });
  it("keeps user IDs within the 64-character column", () => {
    expect(oidcOpenId("user_1")).toBe("oidc:user_1");
    const long = oidcOpenId("x".repeat(200));
    expect(long).toHaveLength(64);
    expect(long).toBe(oidcOpenId("x".repeat(200)));
    expect(long).not.toBe(oidcOpenId("x".repeat(201)));
  });
});

describe("company registry", () => {
  const entry = (env: Record<string, string>) => [
    {
      id: "alpha",
      hosts: [HOST],
      databaseUrl: "mysql://alpha_app:pw@127.0.0.1:3306/alpha",
      storageRoot: "/srv/private/steelbuild-test-alpha",
      env,
    },
  ];
  const base = { APP_ID: "steelbuild-alpha", SESSION_SECRET: "s".repeat(40) };
  it("accepts provider-neutral names with no Manus variables", () => {
    const [t] = validateTenants(
      entry({
        ...base,
        OIDC_ISSUER: ISSUER,
        OIDC_CLIENT_ID: CLIENT_ID,
        OIDC_CLIENT_SECRET: "provider-secret",
      })
    );
    expect(Object.keys(t.env).some(k => k.startsWith("MANUS_"))).toBe(false);
  });
  it("rejects partial, insecure or reused sign-in settings", () => {
    expect(() =>
      validateTenants(entry({ ...base, OIDC_ISSUER: ISSUER }))
    ).toThrow("together");
    expect(() =>
      validateTenants(
        entry({
          ...base,
          OIDC_ISSUER: "http://login.example.test",
          OIDC_CLIENT_ID: CLIENT_ID,
          OIDC_CLIENT_SECRET: "provider-secret",
        })
      )
    ).toThrow("HTTPS");
    expect(() =>
      validateTenants(
        entry({
          ...base,
          OIDC_ISSUER: ISSUER,
          OIDC_CLIENT_ID: CLIENT_ID,
          OIDC_CLIENT_SECRET: base.SESSION_SECRET,
        })
      )
    ).toThrow("different values");
  });
});

describe("sign-in flow", () => {
  it("starts with PKCE, state and nonce, and a callback on the company's own host", async () => {
    provider(() => ({}));
    await shared(async () => {
      const { url } = await started();
      expect(url.origin + url.pathname).toBe(`${ISSUER}/oauth2/authorize`);
      expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
      expect(url.searchParams.get("redirect_uri")).toBe(
        `https://${HOST}/api/oidc/callback`
      );
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
      expect(url.searchParams.get("scope")).toBe("openid profile email");
      expect(url.toString()).not.toContain("provider-secret");
    });
  });
  it("refuses a host that is not in the company registry", async () => {
    provider(() => ({}));
    await shared(async () => {
      await expect(
        beginOidcLogin(req({}, "", "evil.example.test"), fakeRes() as never)
      ).rejects.toThrow("Unknown company host");
    });
  });
  it("completes a login and sends the PKCE verifier and client secret only to the token endpoint", async () => {
    let nonce = "";
    const calls = provider(async () => ({
      access_token: "at",
      id_token: await idToken({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_1",
        nonce,
        email: "Pat@Example.test",
        email_verified: true,
        name: "Pat Rivera",
      }),
    }));
    await shared(async () => {
      const { url, cookie, state } = await started();
      nonce = url.searchParams.get("nonce")!;
      const res = fakeRes();
      const identity = await completeOidcLogin(
        req({ code: "abc", state }, cookie),
        res as never
      );
      expect(identity).toEqual({
        openId: "oidc:user_1",
        name: "Pat Rivera",
        email: "pat@example.test",
        emailVerified: true,
        loginMethod: "oidc",
      });
      expect(res.cleared).toContain(OIDC_TX_COOKIE);
    });
    const tokenCall = calls.find(c => c.url.endsWith("/oauth2/token"))!;
    expect(tokenCall.body!.get("code_verifier")).toMatch(/^[\w-]{43}$/);
    expect(tokenCall.body!.get("client_secret")).toBe("provider-secret");
    expect(tokenCall.body!.get("redirect_uri")).toBe(
      `https://${HOST}/api/oidc/callback`
    );
  });
  it("rejects a callback this browser did not start", async () => {
    provider(() => ({}));
    await shared(async () => {
      const { cookie } = await started();
      await expect(
        completeOidcLogin(
          req({ code: "abc", state: "forged" }, cookie),
          fakeRes() as never
        )
      ).rejects.toBeInstanceOf(OidcStateError);
      await expect(
        completeOidcLogin(
          req({ code: "abc", state: "anything" }),
          fakeRes() as never
        )
      ).rejects.toBeInstanceOf(OidcStateError);
    });
  });
  it.each([
    ["a replayed token (wrong nonce)", { nonce: "other" }, "nonce"],
    ["a token for another application", { aud: "someone-else" }, "ID token"],
    ["a token from another issuer", { iss: "https://evil.test" }, "issuer"],
    ["a token with no subject", { sub: undefined }, "subject"],
  ])("rejects %s", async (_name, change, message) => {
    let nonce = "";
    provider(async () => ({
      id_token: await idToken({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_1",
        nonce,
        ...change,
      }),
    }));
    await shared(async () => {
      const { url, cookie, state } = await started();
      nonce = url.searchParams.get("nonce")!;
      await expect(
        completeOidcLogin(
          req({ code: "abc", state }, cookie),
          fakeRes() as never
        )
      ).rejects.toThrow(message);
    });
  });
  it("rejects a token signed with the client secret instead of the provider's key", async () => {
    let nonce = "";
    provider(async () => ({
      id_token: await idToken(
        { iss: ISSUER, aud: CLIENT_ID, sub: "user_1", nonce },
        new TextEncoder().encode("provider-secret".padEnd(32, "x"))
      ),
    }));
    await shared(async () => {
      const { url, cookie, state } = await started();
      nonce = url.searchParams.get("nonce")!;
      await expect(
        completeOidcLogin(
          req({ code: "abc", state }, cookie),
          fakeRes() as never
        )
      ).rejects.toThrow("ID token rejected");
    });
  });
  it("rejects provider metadata that names a different issuer", async () => {
    provider(() => ({}), { issuer: "https://evil.test" });
    await shared(async () => {
      await expect(beginOidcLogin(req(), fakeRes() as never)).rejects.toThrow(
        "different issuer"
      );
    });
  });
  it("reads the profile from userinfo when the ID token has none, and treats it as unverified", async () => {
    let nonce = "";
    provider(async () => ({
      access_token: "at",
      id_token: await idToken({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_1",
        nonce,
      }),
    }));
    await shared(async () => {
      const { url, cookie, state } = await started();
      nonce = url.searchParams.get("nonce")!;
      const identity = await completeOidcLogin(
        req({ code: "abc", state }, cookie),
        fakeRes() as never
      );
      expect(identity.email).toBe("from-userinfo@example.test");
      expect(identity.emailVerified).toBe(false);
    });
  });
});
