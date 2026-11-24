import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkPassword,
  checkPasswordAsync,
  filePath,
  hashPassword,
  hashPasswordAsync,
  storageSignature,
} from "./local";
import { getSessionCookieOptions } from "./_core/cookies";
import { publicPlatformConfig } from "./_core/publicConfig";
afterEach(() => vi.unstubAllEnvs());
describe("standalone local services", () => {
  it("salts password hashes and rejects wrong passwords", () => {
    const value = "test password with twelve characters";
    const first = hashPassword(value);
    expect(first).not.toEqual(hashPassword(value));
    expect(checkPassword(value, first)).toBe(true);
    expect(checkPassword("wrong password", first)).toBe(false);
    expect(checkPassword(value, "malformed")).toBe(false);
  });
  it("non-blocking hashing reads and writes the same format", async () => {
    const value = "correct horse battery staple";
    const hashed = await hashPasswordAsync(value);
    expect(checkPassword(value, hashed)).toBe(true);
    expect(await checkPasswordAsync(value, hashPassword(value))).toBe(true);
    expect(await checkPasswordAsync("wrong password", hashed)).toBe(false);
    expect(await checkPasswordAsync(value, "malformed")).toBe(false);
  });
  it.each([
    "../secret",
    "a/../../secret",
    "a\\secret",
    "/secret",
    "C:/secret",
    "a//b",
    "",
  ])("rejects unsafe storage path %s", key => {
    expect(() => filePath(key)).toThrow();
  });
  it("keeps normal uploads beneath the local data directory", () => {
    vi.stubEnv("LOCAL_DATA_DIR", "local-data");
    expect(filePath("jobs/1/file.pdf").replaceAll("\\", "/")).toMatch(
      /local-data\/uploads\/jobs\/1\/file.pdf$/
    );
  });
  it("binds download signatures to the key and expiry", () => {
    vi.stubEnv("LOCAL_SESSION_SECRET", "test-secret-only");
    expect(storageSignature("a", "1")).not.toEqual(storageSignature("b", "1"));
    expect(storageSignature("a", "1")).not.toEqual(storageSignature("a", "2"));
  });
  it("uses HTTP-only strict cookies for localhost and retains hosted cookie settings", () => {
    vi.stubEnv("LOCAL_MODE", "true");
    expect(getSessionCookieOptions({} as never)).toMatchObject({
      httpOnly: true,
      sameSite: "strict",
      secure: false,
    });
    vi.stubEnv("LOCAL_MODE", "false");
    expect(getSessionCookieOptions({} as never)).toMatchObject({
      httpOnly: true,
      sameSite: "none",
      secure: true,
    });
  });
  it("exposes local mode without local secrets", () => {
    const config = publicPlatformConfig({
      LOCAL_MODE: "true",
      LOCAL_SESSION_SECRET: "private",
    });
    expect(config.localMode).toBe(true);
    expect(JSON.stringify(config)).not.toContain("private");
  });
});
