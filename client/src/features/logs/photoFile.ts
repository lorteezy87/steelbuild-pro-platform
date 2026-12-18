/** Longest edge kept for a field photo: enough to read a weld or a tag, small enough to send on one bar. */
export const LOG_PHOTO_EDGE = 2048;
/** The server accepts up to 8 MB; the shrunk JPEG is usually well under 1 MB. */
export const MAX_LOG_PHOTO_BYTES = 8 * 1024 * 1024;

const KEEP_TYPES = ["image/jpeg", "image/png", "image/webp"];

export async function sha256Hex(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(hash), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

export function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Size a w×h photo so its long edge is at most `edge`. */
export function fitEdge(w: number, h: number, edge = LOG_PHOTO_EDGE) {
  const scale = Math.min(1, edge / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

async function shrinkToJpeg(file: File) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitEdge(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(r =>
    canvas.toBlob(r, "image/jpeg", 0.82)
  );
  if (!blob) throw new Error("This photo could not be read.");
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * The upload for one picked photo. Phone photos are shrunk to a JPEG so they send
 * quickly in the field; a small JPEG/PNG/WebP that can't be decoded is sent as is.
 */
export async function photoForLog(file: File) {
  let bytes: Uint8Array;
  let mimeType: "image/jpeg" | "image/png" | "image/webp" = "image/jpeg";
  try {
    bytes = await shrinkToJpeg(file);
  } catch (error) {
    if (!KEEP_TYPES.includes(file.type) || file.size > MAX_LOG_PHOTO_BYTES)
      throw error instanceof Error
        ? error
        : new Error("This photo could not be read.");
    bytes = new Uint8Array(await file.arrayBuffer());
    mimeType = file.type as typeof mimeType;
  }
  if (bytes.length > MAX_LOG_PHOTO_BYTES)
    throw new Error("Photo is larger than 8 MB.");
  const base = file.name.replace(/\.[^.]*$/, "").slice(0, 240) || "photo";
  return {
    fileName:
      mimeType === "image/jpeg" ? `${base}.jpg` : file.name.slice(0, 255),
    mimeType,
    base64: toBase64(bytes),
    sha256: await sha256Hex(bytes),
  };
}
