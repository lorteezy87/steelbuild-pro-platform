import { describe, expect, it } from "vitest";
import { controlKey } from "./control/crypto";
import { assertDisklessReady, diskless, disklessProblems } from "./diskless";

const ready = {
  DISKLESS: "true",
  CONTROL_DATABASE_URL: "mysql://u:p@db.example.test/control",
  CONTROL_SECRET_KEY: "k".repeat(40),
  FILES_S3_ENDPOINT: "https://files.example.test",
  FILES_S3_BUCKET: "files",
  FILES_S3_ACCESS_KEY_ID: "id",
  FILES_S3_SECRET_ACCESS_KEY: "secret",
};

describe("DISKLESS", () => {
  it("is off unless set to true", () => {
    expect(diskless({})).toBe(false);
    expect(diskless({ DISKLESS: "yes" })).toBe(false);
    expect(diskless({ DISKLESS: " true " })).toBe(true);
  });
  it("is ready when the registry, the key and the bucket are all configured", () => {
    expect(disklessProblems(ready)).toEqual([]);
    expect(() => assertDisklessReady(ready)).not.toThrow();
  });
  it("names each thing that would still need the disk, and never a value", () => {
    const problems = disklessProblems({ DISKLESS: "true" });
    expect(problems).toHaveLength(3);
    expect(problems.join(" ")).toMatch(/CONTROL_DATABASE_URL/);
    expect(problems.join(" ")).toMatch(/CONTROL_SECRET_KEY/);
    expect(problems.join(" ")).toMatch(/FILES_S3/);
    expect(() =>
      assertDisklessReady({ ...ready, CONTROL_SECRET_KEY: "" })
    ).toThrow(/still needs a disk.*CONTROL_SECRET_KEY/);
    expect(() =>
      assertDisklessReady({ ...ready, CONTROL_SECRET_KEY: "" })
    ).not.toThrow(new RegExp(ready.FILES_S3_SECRET_ACCESS_KEY));
  });
  it("reports a half-configured bucket instead of starting", () => {
    const { FILES_S3_BUCKET: _dropped, ...partial } = ready;
    expect(disklessProblems(partial)).toHaveLength(1);
  });
  it("does nothing when off, whatever is missing", () => {
    expect(() => assertDisklessReady({})).not.toThrow();
  });
  it("never makes a key file on a disk that will not last", () => {
    expect(() =>
      controlKey({ DISKLESS: "true", LOCAL_DATA_DIR: "/nonexistent-sbp" })
    ).toThrow(/CONTROL_SECRET_KEY must be set: DISKLESS is on/);
  });
});
