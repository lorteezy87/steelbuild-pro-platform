import { describe, expect, it } from "vitest";
import { readExif } from "./exif";

/** A JPEG header as a phone writes it: time in the Exif block, position in the GPS block. */
export function jpegWithExif({
  little = false,
  stamp = "2026:12:18 14:05:09",
  offset = "-07:00",
  gps = true,
} = {}) {
  const b = new Uint8Array(400);
  const v = new DataView(b.buffer);
  const T = 12; // TIFF start
  const u16 = (o: number, n: number) => v.setUint16(T + o, n, little);
  const u32 = (o: number, n: number) => v.setUint32(T + o, n, little);
  const str = (o: number, s: string) =>
    [...s].forEach((c, i) => v.setUint8(T + o + i, c.charCodeAt(0)));
  const entry = (
    o: number,
    tag: number,
    type: number,
    count: number,
    value: number | string
  ) => {
    u16(o, tag);
    u16(o + 2, type);
    u32(o + 4, count);
    if (typeof value === "string") str(o + 8, value);
    else u32(o + 8, value);
  };
  v.setUint16(0, 0xffd8);
  v.setUint16(2, 0xffe1);
  v.setUint16(4, 390);
  str(6 - T, "Exif");
  str(0, little ? "II" : "MM");
  u16(2, 42);
  u32(4, 8);
  u16(8, gps ? 2 : 1);
  entry(10, 0x8769, 4, 1, 50);
  if (gps) entry(22, 0x8825, 4, 1, 120);
  u16(50, 2);
  entry(52, 0x9003, 2, 20, 90);
  entry(64, 0x9011, 2, 7, 110);
  str(90, stamp);
  str(110, offset);
  u16(120, 4);
  entry(122, 1, 2, 2, "N");
  entry(134, 2, 5, 3, 180);
  entry(146, 3, 2, 2, "W");
  entry(158, 4, 5, 3, 204);
  [33, 1, 24, 1, 5400, 100].forEach((n, i) => u32(180 + i * 4, n));
  [111, 1, 47, 1, 0, 1].forEach((n, i) => u32(204 + i * 4, n));
  return b;
}

describe("photo time and position", () => {
  for (const little of [false, true])
    it(`reads both byte orders (${little ? "little" : "big"} endian)`, () => {
      const d = readExif(jpegWithExif({ little }));
      expect(d.takenAt).toBe("2026-12-18T21:05:09.000Z");
      expect(d.latitude).toBeCloseTo(33.415, 5);
      expect(d.longitude).toBeCloseTo(-111.78333, 4);
    });
  it("gives the time alone when the phone removed the position", () => {
    expect(Object.keys(readExif(jpegWithExif({ gps: false })))).toEqual([
      "takenAt",
    ]);
  });
  it("gives nothing for a blank stamp, a PNG or a cut-off file", () => {
    expect(
      readExif(jpegWithExif({ stamp: "0000:00:00 00:00:00", gps: false }))
    ).toEqual({});
    expect(readExif(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toEqual(
      {}
    );
    expect(readExif(jpegWithExif().slice(0, 40))).toEqual({});
    expect(readExif(new Uint8Array())).toEqual({});
  });
});
