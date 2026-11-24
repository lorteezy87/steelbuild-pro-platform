import { describe, expect, it } from "vitest";
import { STALE_BUILD_KEY, shouldReloadForStaleBuild } from "./staleBuild";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
};

describe("stale build reload", () => {
  it("reloads once, then not again within a minute", () => {
    const storage = memory();
    const env = { online: true, path: "/jobs/1/schedule", storage };
    expect(shouldReloadForStaleBuild({ ...env, now: 1_000_000 })).toBe(true);
    expect(storage.data.get(STALE_BUILD_KEY)).toBe("1000000");
    expect(shouldReloadForStaleBuild({ ...env, now: 1_030_000 })).toBe(false);
    expect(shouldReloadForStaleBuild({ ...env, now: 1_061_000 })).toBe(true);
  });

  it("never reloads offline, on the field offline screen, or without storage", () => {
    expect(
      shouldReloadForStaleBuild({
        online: false,
        path: "/jobs",
        now: 1,
        storage: memory(),
      })
    ).toBe(false);
    expect(
      shouldReloadForStaleBuild({
        online: true,
        path: "/field-offline",
        now: 1,
        storage: memory(),
      })
    ).toBe(false);
    expect(
      shouldReloadForStaleBuild({
        online: true,
        path: "/jobs",
        now: 1,
        storage: null,
      })
    ).toBe(false);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {},
    };
    expect(
      shouldReloadForStaleBuild({
        online: true,
        path: "/jobs",
        now: 1,
        storage: blocked,
      })
    ).toBe(false);
  });
});
