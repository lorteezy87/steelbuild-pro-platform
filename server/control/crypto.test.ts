import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { controlKey, controlKeySource, seal, unseal } from "./crypto";

describe("the key that opens company settings", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "control-key-"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const SECRET = "a-configured-secret-of-at-least-32-characters";

  it("comes from configuration when set, and says so without reading it", () => {
    const env = { CONTROL_SECRET_KEY: SECRET, LOCAL_DATA_DIR: dir };
    expect(controlKeySource(env)).toBe("configuration");
    expect(controlKeySource({ LOCAL_DATA_DIR: dir })).toBe("file");
    expect(controlKey(env)).toHaveLength(32);
    expect(() =>
      controlKey({ CONTROL_SECRET_KEY: "too short", LOCAL_DATA_DIR: dir })
    ).toThrow(/at least 32/);
  });

  it("moves from disk to configuration with the same value and still opens what was sealed", async () => {
    const onDisk = { LOCAL_DATA_DIR: dir };
    const sealed = seal({ databaseUrl: "mysql://company" }, controlKey(onDisk));
    // The operator copies the file's contents into CONTROL_SECRET_KEY.
    const material = (
      await readFile(path.join(dir, "private", "control.key"), "utf8")
    ).trim();
    const configured = { CONTROL_SECRET_KEY: material, LOCAL_DATA_DIR: dir };
    expect(controlKey(configured).equals(controlKey(onDisk))).toBe(true);
    expect(unseal(sealed, controlKey(configured))).toEqual({
      databaseUrl: "mysql://company",
    });
  });

  it("refuses a disk key when the server is told secrets must come from configuration", async () => {
    const fresh = await mkdtemp(path.join(tmpdir(), "control-key-strict-"));
    try {
      expect(() =>
        controlKey({
          LOCAL_DATA_DIR: fresh,
          REQUIRE_CONFIGURED_SECRETS: "true",
        })
      ).toThrow(/CONTROL_SECRET_KEY must be set/);
      // Nothing was written: a second process must not invent its own key.
      await expect(
        readFile(path.join(fresh, "private", "control.key"))
      ).rejects.toThrow();
      expect(
        controlKey({
          LOCAL_DATA_DIR: fresh,
          REQUIRE_CONFIGURED_SECRETS: "true",
          CONTROL_SECRET_KEY: SECRET,
        })
      ).toHaveLength(32);
    } finally {
      await rm(fresh, { recursive: true, force: true });
    }
  });
});
