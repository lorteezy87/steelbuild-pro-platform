import { authFetch } from "@/lib/authFetch";
import { fitEdge } from "@/features/logs/photoFile";
import type { Receipt } from "./reportPdf";

/** Sharp enough to read the small print on a page, small enough to email twenty of them. */
const PDF_IMAGE_EDGE = 1700;

/**
 * An image as an upright JPEG. Phone photos say which way is up in a tag that PDF readers ignore, and WebP
 * cannot go in a PDF at all: drawing it once settles both.
 */
async function toJpeg(blob: Blob, edge: number): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = fitEdge(bitmap.width, bitmap.height, edge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const draw = canvas.getContext("2d")!;
  draw.fillStyle = "#fff"; // a transparent PNG would turn black
  draw.fillRect(0, 0, width, height);
  draw.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const out = await new Promise<Blob | null>(r =>
    canvas.toBlob(r, "image/jpeg", 0.8)
  );
  canvas.width = canvas.height = 0; // phones hold on to canvas memory otherwise
  if (!out) throw new Error("not an image this browser can read");
  return new Uint8Array(await out.arrayBuffer());
}

export async function loadReceipt(url: string): Promise<Receipt> {
  try {
    const response = await authFetch(url);
    if (!response.ok) throw new Error("it did not load");
    const blob = await response.blob();
    const head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
    // Told apart by content: files are served without a trustworthy type.
    if (new TextDecoder("latin1").decode(head).includes("%PDF-"))
      return { kind: "pdf", bytes: new Uint8Array(await blob.arrayBuffer()) };
    return {
      kind: "image",
      type: "jpeg",
      bytes: await toJpeg(blob, PDF_IMAGE_EDGE),
    };
  } catch (error) {
    return {
      kind: "missing",
      reason: error instanceof Error ? error.message : "it did not load",
    };
  }
}

/** The letterhead's logo, or null: a report prints without one. */
export async function loadLogo(url: string) {
  if (!url) return null;
  try {
    const response = await authFetch(url);
    if (!response.ok) return null;
    return {
      type: "jpeg" as const,
      bytes: await toJpeg(await response.blob(), 400),
    };
  } catch {
    return null;
  }
}
