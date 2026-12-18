import { describe, expect, it } from "vitest";
import { fitEdge, LOG_PHOTO_EDGE, sha256Hex, toBase64 } from "./photoFile";

describe("log photo sizing", () => {
  it("shrinks a 12 MP phone photo to the long-edge limit, keeping its shape", () => {
    expect(fitEdge(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitEdge(3024, 4032)).toEqual({ width: 1536, height: 2048 });
  });
  it("never enlarges a small photo", () => {
    expect(fitEdge(800, 600)).toEqual({ width: 800, height: 600 });
    expect(LOG_PHOTO_EDGE).toBe(2048);
  });
  it("encodes bytes the way the server checks them", async () => {
    const bytes = new TextEncoder().encode("hello");
    expect(toBase64(bytes)).toBe("aGVsbG8=");
    expect(await sha256Hex(bytes)).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
  });
});
