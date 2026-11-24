import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the logo and icon files against silent corruption (e.g. a line-ending
 * conversion stripping bytes from a binary during an import), which leaves the
 * browser showing a broken image instead of the SteelBuild Pro logo.
 */
const pub = (f: string) =>
  readFileSync(path.resolve(__dirname, "../public", f));

describe("brand assets are intact", () => {
  it.each([
    "brand/steelbuild-pro-badge-480.webp",
    "brand/steelbuild-pro-badge-960.webp",
    "brand/steelbuild-pro-icon-96.webp",
  ])("%s has a complete WebP container", f => {
    const b = pub(f);
    expect(b.subarray(0, 4).toString("latin1")).toBe("RIFF");
    expect(b.subarray(8, 12).toString("latin1")).toBe("WEBP");
    expect(b.readUInt32LE(4) + 8).toBe(b.length);
  });

  it.each(["favicon-64.png", "apple-touch-icon.png"])(
    "%s is a complete PNG",
    f => {
      const b = pub(f);
      expect([...b.subarray(0, 8)]).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      expect(b.subarray(b.length - 8, b.length - 4).toString("latin1")).toBe(
        "IEND"
      );
    }
  );

  it("steelbuild.ico images lie within the file", () => {
    const b = pub("steelbuild.ico");
    expect(b.readUInt16LE(2)).toBe(1);
    const count = b.readUInt16LE(4);
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16;
      expect(
        b.readUInt32LE(entry + 12) + b.readUInt32LE(entry + 8)
      ).toBeLessThanOrEqual(b.length);
    }
  });
});
