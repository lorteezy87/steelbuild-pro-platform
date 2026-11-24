import { afterEach, describe, expect, it } from "vitest";
import { publicOrigin, isSelfHosted } from "./local";
import { getSessionCookieOptions } from "./_core/cookies";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("self-hosted mode (LOCAL_MODE + PUBLIC_ORIGIN)", () => {
  it("is off for the desktop edition", () => {
    process.env.LOCAL_MODE = "true";
    delete process.env.PUBLIC_ORIGIN;
    expect(isSelfHosted()).toBe(false);
    expect(getSessionCookieOptions({} as any).secure).toBe(false);
  });

  it("is off when LOCAL_MODE is not enabled, even with PUBLIC_ORIGIN", () => {
    delete process.env.LOCAL_MODE;
    process.env.PUBLIC_ORIGIN = "https://steel.example.com";
    expect(publicOrigin()).toBeNull();
  });

  it("normalizes the origin and requires https", () => {
    process.env.LOCAL_MODE = "true";
    process.env.PUBLIC_ORIGIN = "https://steel.example.com/some/path";
    expect(publicOrigin()).toBe("https://steel.example.com");
    process.env.PUBLIC_ORIGIN = "http://steel.example.com";
    expect(() => publicOrigin()).toThrow(/https/);
  });

  it("issues secure, strict session cookies", () => {
    process.env.LOCAL_MODE = "true";
    process.env.PUBLIC_ORIGIN = "https://steel.example.com";
    const options = getSessionCookieOptions({} as any);
    expect(options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
    });
  });
});

import { isKnownDevice, knownDeviceToken } from "./local";

describe("known-device cookie (exempts returning browsers from the site-wide sign-in ceiling)", () => {
  const now = Date.UTC(2026, 10, 13);
  it("accepts a token it issued and refuses expired, altered or foreign ones", () => {
    process.env.LOCAL_SESSION_SECRET = "a".repeat(96);
    const token = knownDeviceToken(now + 1000);
    expect(isKnownDevice(token, now)).toBe(true);
    expect(isKnownDevice(token, now + 2000)).toBe(false);
    expect(
      isKnownDevice(token.replace(/^\d+/, String(now + 9_000_000)), now)
    ).toBe(false);
    expect(
      isKnownDevice(token.slice(0, -1) + (token.endsWith("0") ? "1" : "0"), now)
    ).toBe(false);
    for (const junk of [
      undefined,
      "",
      "x",
      "1.2",
      `${now + 1000}.`,
      `${now + 1000}.zz`,
    ])
      expect(isKnownDevice(junk, now)).toBe(false);
    process.env.LOCAL_SESSION_SECRET = "b".repeat(96);
    expect(isKnownDevice(token, now)).toBe(false);
  });
});
