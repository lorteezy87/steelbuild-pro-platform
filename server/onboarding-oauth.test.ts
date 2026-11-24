import { describe, it, expect, vi, beforeEach } from "vitest";
import { encodeOAuthState, OAUTH_STATE_COOKIE } from "../shared/const";
const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  exchange: vi.fn(),
  info: vi.fn(),
  member: vi.fn(),
  upsert: vi.fn(),
  session: vi.fn(),
}));
vi.mock("./services/invitations", () => ({
  INVITE_COOKIE: "__Host-keystone_invite",
  claimInvite: mocks.claim,
}));
vi.mock("./services/firstAdmin", () => ({
  claimFirstAdmin: vi.fn(async () => false),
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
  sdk: {
    exchangeCodeForToken: mocks.exchange,
    getUserInfo: mocks.info,
    createSessionToken: mocks.session,
  },
}));
import { registerOAuthRoutes } from "./_core/oauth";
describe("invitation OAuth boundary", () => {
  let callback: any;
  const request = (cookie = true) => ({
    query: {
      code: "provider-code",
      state: encodeOAuthState({
        redirectUri: "https://alpha.example.test/api/oauth/callback",
        nonce: "nonce",
      }),
    },
    headers: {
      host: "alpha.example.test",
      cookie: `${OAUTH_STATE_COOKIE}=nonce${cookie ? "; __Host-keystone_invite=" + "a".repeat(64) : ""}`,
    },
  });
  const response = () => {
    const r: any = {
      clearCookie: vi.fn(),
      cookie: vi.fn(),
      redirect: vi.fn(),
      json: vi.fn(),
      status: vi.fn(),
    };
    r.status.mockReturnValue(r);
    return r;
  };
  beforeEach(() => {
    vi.resetAllMocks();
    registerOAuthRoutes({
      get: (path: string, fn: any) => {
        if (path === "/api/oauth/callback") callback = fn;
      },
    } as any);
    mocks.exchange.mockResolvedValue({ accessToken: "provider-access" });
    mocks.info.mockResolvedValue({
      openId: "stable-id",
      name: "Claimant",
      email: "unverified@example.invalid",
    });
    mocks.claim.mockResolvedValue({ id: 1 });
  });
  it("records only a claim without provisioning or issuing an auth session", async () => {
    const res = response();
    await callback(request(), res);
    expect(mocks.claim).toHaveBeenCalledWith(
      "a".repeat(64),
      expect.objectContaining({ openId: "stable-id" })
    );
    expect(res.redirect).toHaveBeenCalledWith(302, "/join?claimed=1");
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });
  it("rejects replayed/expired/revoked claims with no normal login fallback", async () => {
    mocks.claim.mockRejectedValue(new Error("invalid"));
    const res = response();
    await callback(request(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.member).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it("still rejects an unknown identity without an invitation", async () => {
    mocks.member.mockResolvedValue(undefined);
    const res = response();
    await callback(request(false), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("does not exchange or claim when OAuth browser nonce is absent", async () => {
    const req = request();
    req.headers.cookie = "__Host-keystone_invite=" + "a".repeat(64);
    const res = response();
    await callback(req, res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
