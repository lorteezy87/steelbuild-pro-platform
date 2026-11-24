import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { TRPCError } from "@trpc/server";
import {
  COOKIE_NAME,
  SERVICE_UNAVAILABLE_MSG,
  UNAUTHED_ERR_MSG,
} from "../shared/const";

const mocks = vi.hoisted(() => ({
  member: vi.fn(),
  upsert: vi.fn(),
  owner: "",
}));
vi.mock("./tenancy", () => ({
  sharedHosting: () => false,
  requireTenant: () => {
    throw new Error("no tenant");
  },
}));
vi.mock("./_core/env", () => ({
  ENV: {
    get appId() {
      return "steelbuild-local";
    },
    get cookieSecret() {
      return "single-company-session-secret-32-chars-min";
    },
    get ownerOpenId() {
      return mocks.owner;
    },
  },
}));
vi.mock("./db", () => ({
  getUserByOpenId: mocks.member,
  upsertUser: mocks.upsert,
}));
import { LAST_SEEN_WRITE_MS, sdk } from "./_core/sdk";
import { createContext } from "./_core/context";

const member = (lastSignedIn: Date, extra: object = {}) => ({
  id: 7,
  openId: "desktop:pm",
  name: "PM",
  isActive: true,
  accessType: "full",
  role: "user",
  lastSignedIn,
  ...extra,
});
const request = async () =>
  ({
    headers: {
      cookie: `${COOKIE_NAME}=${await sdk.createSessionToken("desktop:pm")}`,
    },
    path: "/api/trpc/x",
  }) as Request;
const context = async (req: Request) => createContext({ req, res: {} } as any);

describe("sign-in check when the database is not answering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.owner = "";
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("answers 'unavailable', never 'please sign in', so the browser keeps the user's screen", async () => {
    mocks.member.mockRejectedValue(
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:3306"), {
        code: "ECONNREFUSED",
      })
    );
    const failure = await context(await request()).catch(error => error);
    expect(failure).toBeInstanceOf(TRPCError);
    expect(failure.code).toBe("SERVICE_UNAVAILABLE");
    expect(failure.message).toBe(SERVICE_UNAVAILABLE_MSG);
    // The client redirects to sign-in on exactly this text; an outage must never produce it.
    expect(failure.message).not.toBe(UNAUTHED_ERR_MSG);
    expect(failure.message).not.toContain("ECONNREFUSED");
  });

  it("still treats a missing, forged or disabled session as simply not signed in", async () => {
    expect(
      (await context({ headers: {}, path: "/api/trpc/x" } as Request)).user
    ).toBeNull();
    expect(
      (
        await context({
          headers: { cookie: `${COOKIE_NAME}=forged` },
          path: "/api/trpc/x",
        } as Request)
      ).user
    ).toBeNull();
    mocks.member.mockResolvedValue(member(new Date(), { isActive: false }));
    expect((await context(await request())).user).toBeNull();
    mocks.member.mockResolvedValue(member(new Date()));
    expect((await context(await request())).user).toMatchObject({ id: 7 });
  });
});

describe("last-seen stamp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.owner = "";
  });

  it("is not rewritten on every request, only once it is a few minutes old", async () => {
    mocks.member.mockResolvedValue(member(new Date(Date.now() - 30_000)));
    for (let i = 0; i < 5; i++) await sdk.authenticateRequest(await request());
    expect(mocks.upsert).not.toHaveBeenCalled();
    mocks.member.mockResolvedValue(
      member(new Date(Date.now() - LAST_SEEN_WRITE_MS - 1_000))
    );
    await sdk.authenticateRequest(await request());
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(mocks.upsert.mock.calls[0][0]).toMatchObject({
      openId: "desktop:pm",
    });
  });

  it("still promotes the configured owner at once", async () => {
    mocks.owner = "desktop:pm";
    mocks.member.mockResolvedValue(member(new Date()));
    await sdk.authenticateRequest(await request());
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    mocks.member.mockResolvedValue(member(new Date(), { role: "admin" }));
    await sdk.authenticateRequest(await request());
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
  });
});
