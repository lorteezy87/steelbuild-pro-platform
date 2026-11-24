import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  member: vi.fn(),
  upsert: vi.fn(),
  session: vi.fn(),
  enabled: vi.fn(),
  begin: vi.fn(),
  complete: vi.fn(),
  firstAdmin: vi.fn(),
}));
vi.mock("./services/invitations", () => ({
  INVITE_COOKIE: "__Host-keystone_invite",
  claimInvite: mocks.claim,
}));
vi.mock("./services/firstAdmin", () => ({
  claimFirstAdmin: mocks.firstAdmin,
}));
vi.mock("./tenancy", () => ({
  sharedHosting: () => true,
  requireTenant: () => ({ hosts: ["alpha.example.test"] }),
}));
vi.mock("./db", () => ({
  getUserByOpenId: mocks.member,
  upsertUser: mocks.upsert,
}));
vi.mock("./_core/sdk", () => ({
  sdk: { createSessionToken: mocks.session },
}));
vi.mock("./_core/oidc", () => {
  class OidcStateError extends Error {}
  return {
    OIDC_TX_COOKIE: "__Host-oidc_tx",
    OidcStateError,
    oidcEnabled: mocks.enabled,
    beginOidcLogin: mocks.begin,
    completeOidcLogin: mocks.complete,
  };
});
import { COOKIE_NAME } from "../shared/const";
import { OIDC_SESSION_MS, registerOAuthRoutes } from "./_core/oauth";
import { OidcStateError } from "./_core/oidc";

describe("standards-based sign-in routes", () => {
  const routes = new Map<string, any>();
  const request = (cookie = "", query: Record<string, string> = {}) => ({
    query: { code: "c", state: "s", ...query },
    headers: { host: "alpha.example.test", cookie },
    protocol: "https",
  });
  const response = () => {
    const r: any = {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      redirect: vi.fn(),
      json: vi.fn(),
      status: vi.fn(),
      set: vi.fn(),
    };
    r.status.mockReturnValue(r);
    return r;
  };
  const identity = {
    openId: "oidc:user_1",
    name: "Pat Rivera",
    email: "pat@example.test",
    emailVerified: true,
    loginMethod: "oidc",
  };
  beforeEach(() => {
    vi.resetAllMocks();
    routes.clear();
    registerOAuthRoutes({
      get: (path: string, fn: any) => routes.set(path, fn),
    } as any);
    mocks.enabled.mockReturnValue(true);
    mocks.complete.mockResolvedValue(identity);
    mocks.session.mockResolvedValue("signed-session");
    mocks.firstAdmin.mockResolvedValue(false);
  });

  it("lets the bootstrap's first administrator in, and only with a provider-verified address", async () => {
    mocks.firstAdmin.mockResolvedValue(true);
    mocks.member
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue({ isActive: true, accessType: "full" });
    const res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(mocks.firstAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        openId: "oidc:user_1",
        verifiedEmail: "pat@example.test",
      })
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "/");
    expect(mocks.session).toHaveBeenCalled();

    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.complete.mockResolvedValue({ ...identity, emailVerified: false });
    mocks.member.mockResolvedValue(undefined);
    mocks.firstAdmin.mockResolvedValue(false);
    const refused = response();
    await routes.get("/api/oidc/callback")(request(), refused);
    expect(mocks.firstAdmin.mock.calls[0][0].verifiedEmail).toBeNull();
    expect(refused.status).toHaveBeenCalledWith(403);
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("never offers the first-administrator claim to an existing member", async () => {
    mocks.member.mockResolvedValue({ isActive: false, accessType: "full" });
    const res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(mocks.firstAdmin).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("is absent for a company without a provider", async () => {
    mocks.enabled.mockReturnValue(false);
    for (const path of ["/api/auth/login", "/api/oidc/callback"]) {
      const res = response();
      await routes.get(path)(request(), res);
      expect(res.status).toHaveBeenCalledWith(404);
    }
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("redirects to the provider to start", async () => {
    mocks.begin.mockResolvedValue("https://login.example.test/authorize?x=1");
    const res = response();
    await routes.get("/api/auth/login")(request(), res);
    expect(res.redirect).toHaveBeenCalledWith(
      302,
      "https://login.example.test/authorize?x=1"
    );
  });
  it("issues a 30-day session to an active member", async () => {
    mocks.member.mockResolvedValue({ isActive: true, accessType: "full" });
    const res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        openId: "oidc:user_1",
        email: "pat@example.test",
        loginMethod: "oidc",
      })
    );
    expect(mocks.session).toHaveBeenCalledWith("oidc:user_1", {
      name: "Pat Rivera",
      expiresInMs: OIDC_SESSION_MS,
    });
    expect(res.cookie).toHaveBeenCalledWith(
      COOKIE_NAME,
      "signed-session",
      expect.objectContaining({ maxAge: OIDC_SESSION_MS, httpOnly: true })
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "/");
  });
  it.each([
    ["an unknown person", undefined],
    ["a deactivated member", { isActive: false, accessType: "full" }],
    ["a passive record", { isActive: true, accessType: "passive" }],
  ])("refuses %s with no session", async (_name, member) => {
    mocks.member.mockResolvedValue(member);
    const res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });
  it("does not store an address the provider has not verified", async () => {
    mocks.complete.mockResolvedValue({ ...identity, emailVerified: false });
    mocks.member.mockResolvedValue({ isActive: true, accessType: "full" });
    await routes.get("/api/oidc/callback")(request(), response());
    expect(mocks.upsert.mock.calls[0][0].email).toBeUndefined();
  });
  it("records an invitation claim without signing the person in", async () => {
    mocks.claim.mockResolvedValue({ id: 1 });
    const res = response();
    await routes.get("/api/oidc/callback")(
      request("__Host-keystone_invite=" + "a".repeat(64)),
      res
    );
    expect(mocks.claim).toHaveBeenCalledWith(
      "a".repeat(64),
      expect.objectContaining({ openId: "oidc:user_1" })
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "/join?claimed=1");
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("answers a forged or stale callback with 403 and a provider fault with 500", async () => {
    mocks.complete.mockRejectedValue(new OidcStateError("invalid"));
    let res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    mocks.complete.mockRejectedValue(new Error("ID token rejected"));
    res = response();
    await routes.get("/api/oidc/callback")(request(), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("returns to the sign-in page when the person cancels at the provider", async () => {
    const res = response();
    await routes.get("/api/oidc/callback")(
      request("", { error: "access_denied" }),
      res
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "/");
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});
