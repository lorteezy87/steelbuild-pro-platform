import { AsyncLocalStorage } from "node:async_hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { COOKIE_NAME } from "../shared/const";

const mocks = vi.hoisted(() => ({
  member: vi.fn(),
  upsert: vi.fn(),
  active: true,
}));
const scope = new AsyncLocalStorage<{ id: string; secret: string }>();
vi.mock("./tenancy", () => ({
  sharedHosting: () => true,
  requireTenant: () => {
    const t = scope.getStore();
    if (!t) throw new Error("Tenant required");
    return t;
  },
}));
vi.mock("./_core/env", () => ({
  ENV: {
    get appId() {
      return "same-provider-project";
    },
    get cookieSecret() {
      return scope.getStore()?.secret;
    },
  },
}));
vi.mock("./db", () => ({
  getUserByOpenId: mocks.member,
  upsertUser: mocks.upsert,
}));
import { sdk } from "./_core/sdk";
import { getSessionCookieOptions } from "./_core/cookies";

const a = {
  id: "alpha",
  secret: "alpha-session-secret-at-least-32-characters",
};
const b = { id: "beta", secret: "beta-session-secret-at-least-32-characters" };
const req = (token: string) =>
  ({
    headers: { cookie: `${COOKIE_NAME}=${token}` },
    path: "/api/trpc/ref",
  }) as Request;
describe("shared tenant authentication boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("accepts the issuing tenant and rejects cross-tenant cookie replay", async () => {
    const token = await scope.run(a, () =>
      sdk.createSessionToken("verified-provider-user")
    );
    expect(await scope.run(a, () => sdk.verifySession(token))).toMatchObject({
      openId: "verified-provider-user",
    });
    expect(await scope.run(b, () => sdk.verifySession(token))).toBeNull();
    // Audience and tenant claims still protect against accidental secret reuse.
    expect(
      await scope.run({ ...b, secret: a.secret }, () =>
        sdk.verifySession(token)
      )
    ).toBeNull();
  });
  it("does not authenticate without tenant context", async () => {
    const token = await scope.run(a, () => sdk.createSessionToken("member"));
    expect(await sdk.verifySession(token)).toBeNull();
  });
  it.each([
    undefined,
    { isActive: false, accessType: "full" },
    { isActive: true, accessType: "passive" },
  ])(
    "denies absent or disabled membership without OAuth auto-provisioning: %j",
    async member => {
      mocks.member.mockResolvedValue(member);
      const token = await scope.run(a, () => sdk.createSessionToken("member"));
      await expect(
        scope.run(a, () => sdk.authenticateRequest(req(token)))
      ).rejects.toThrow();
      expect(mocks.upsert).not.toHaveBeenCalled();
    }
  );
  it("rejects synthetic platform task users even with a valid tenant signature", async () => {
    const token = await scope.run(a, () =>
      sdk.createSessionToken("cron_operator")
    );
    await expect(
      scope.run(a, () => sdk.authenticateRequest(req(token)))
    ).rejects.toThrow("no tenant membership");
    expect(mocks.member).not.toHaveBeenCalled();
  });
  it("uses secure host-only cookies", () => {
    expect(getSessionCookieOptions({} as Request)).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: true,
    });
  });
});
