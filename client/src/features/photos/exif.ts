import type { PhotoDetails } from "@shared/photoDetails";

export type CameraDetails = Pick<
  PhotoDetails,
  "takenAt" | "latitude" | "longitude"
>;

/** Enough of the file for the camera's header; the picture itself is not read. */
const HEAD_BYTES = 256 * 1024;

/**
 * When and where a JPEG was taken, from its EXIF header. Returns only what is there: many phones strip the
 * GPS position before a browser sees the photo, and PNG or WebP files usually carry neither.
 */
export function readExif(bytes: Uint8Array): CameraDetails {
  try {
    return parse(bytes);
  } catch {
    // A damaged header costs the details, never the photo.
    return {};
  }
}

export async function cameraDetails(file: File): Promise<CameraDetails> {
  try {
    return readExif(
      new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())
    );
  } catch {
    return {};
  }
}

function parse(bytes: Uint8Array): CameraDetails {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0) !== 0xffd8) return {};
  let at = 2;
  while (at + 10 < view.byteLength) {
    const marker = view.getUint16(at);
    if (marker >> 8 !== 0xff || marker === 0xffda) return {};
    const size = view.getUint16(at + 2);
    // "Exif" then two zero bytes
    if (marker === 0xffe1 && view.getUint32(at + 4) === 0x45786966)
      return tiff(view, at + 10);
    at += 2 + size;
  }
  return {};
}

type Entry = { type: number; count: number; at: number };

function tiff(view: DataView, start: number): CameraDetails {
  const little = view.getUint16(start) === 0x4949;
  const u16 = (o: number) => view.getUint16(o, little);
  const u32 = (o: number) => view.getUint32(o, little);
  const directory = (offset: number) => {
    const out = new Map<number, Entry>();
    const n = u16(start + offset);
    for (let i = 0; i < n; i++) {
      const e = start + offset + 2 + i * 12;
      const type = u16(e + 2),
        count = u32(e + 4);
      const width = type === 5 || type === 10 ? 8 : type === 3 ? 2 : 1;
      const inline = type === 4 || type === 9 || width * count <= 4;
      out.set(u16(e), {
        type,
        count,
        at: inline ? e + 8 : start + u32(e + 8),
      });
    }
    return out;
  };
  const text = (e?: Entry) => {
    if (!e || e.type !== 2) return "";
    let s = "";
    for (let i = 0; i < Math.min(e.count, 40); i++) {
      const c = view.getUint8(e.at + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const degrees = (e?: Entry) => {
    if (!e || e.type !== 5 || e.count !== 3) return null;
    const part = (i: number) => u32(e.at + i * 8) / u32(e.at + i * 8 + 4);
    const v = part(0) + part(1) / 60 + part(2) / 3600;
    return Number.isFinite(v) ? v : null;
  };

  const out: CameraDetails = {};
  const main = directory(u32(start + 4));
  const exifAt = main.get(0x8769);
  const exif = exifAt ? directory(u32(exifAt.at)) : null;
  const stamp = text(exif?.get(0x9003)) || text(main.get(0x0132));
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(stamp);
  if (m) {
    // The camera writes its own clock; without an offset it is read as this device's time zone.
    const offset = text(exif?.get(0x9011));
    const zone = /^[+-]\d\d:\d\d$/.test(offset) ? offset : "";
    const t = new Date(
      `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`
    );
    if (Number.isFinite(t.getTime())) out.takenAt = t.toISOString();
  }
  const gpsAt = main.get(0x8825);
  if (gpsAt) {
    const gps = directory(u32(gpsAt.at));
    const lat = degrees(gps.get(2)),
      lng = degrees(gps.get(4));
    // 0,0 is what a phone writes when it had no fix.
    if (lat != null && lng != null && (lat || lng) && lat <= 90 && lng <= 180) {
      out.latitude = text(gps.get(1)) === "S" ? -lat : lat;
      out.longitude = text(gps.get(3)) === "W" ? -lng : lng;
    }
  }
  return out;
}
