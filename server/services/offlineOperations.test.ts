import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  operationPayloadHash,
  assertReportRevision,
} from "./offlineOperations";
import { decodeReportPhoto, reportPhotoInput } from "./dailyReportPhotos";

const photo = (
  bytes: Buffer,
  mimeType: "image/png" | "image/jpeg" | "image/webp" = "image/png"
) => ({
  fileName: "field.png",
  mimeType,
  base64: bytes.toString("base64"),
  sha256: createHash("sha256").update(bytes).digest("hex"),
});
describe("offline operation contract", () => {
  it("hashes semantic field ordering consistently and detects content changes", () => {
    expect(operationPayloadHash({ b: 2, a: { z: 3, x: 1 } })).toBe(
      operationPayloadHash({ a: { x: 1, z: 3 }, b: 2 })
    );
    expect(operationPayloadHash({ crew: [1, 2] })).not.toBe(
      operationPayloadHash({ crew: [2, 1] })
    );
    expect(operationPayloadHash({ note: "before" })).not.toBe(
      operationPayloadHash({ note: "after" })
    );
  });
  it("rejects stale revisions with a conflict", () => {
    expect(() => assertReportRevision(3, 2)).toThrow(/revision 3/);
    expect(() => assertReportRevision(3, 3)).not.toThrow();
    expect(() => assertReportRevision(3)).not.toThrow();
  });
  it("accepts supported signatures with verified bytes", () => {
    const png = photo(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(decodeReportPhoto(png).toString("base64")).toBe(png.base64);
    expect(
      decodeReportPhoto(photo(Buffer.from([255, 216, 255, 224]), "image/jpeg"))
    ).toHaveLength(4);
    expect(
      decodeReportPhoto(photo(Buffer.from("RIFFxxxxWEBP"), "image/webp"))
    ).toHaveLength(12);
  });
  it("rejects hash mismatches, malformed base64, type spoofing and oversized input", () => {
    const png = photo(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(() => decodeReportPhoto({ ...png, sha256: "0".repeat(64) })).toThrow(
      /checksum/
    );
    expect(() =>
      decodeReportPhoto({ ...png, base64: png.base64 + "!" })
    ).toThrow(/encoding/);
    expect(() => decodeReportPhoto({ ...png, mimeType: "image/jpeg" })).toThrow(
      /image type/
    );
    expect(() =>
      reportPhotoInput.parse({
        operationId: "f1ad50b7-398f-4459-88d9-e75947335d94",
        projectId: 1,
        reportId: 1,
        file: { ...png, base64: "A".repeat(12 * 1024 * 1024) },
      })
    ).toThrow();
  });
});
