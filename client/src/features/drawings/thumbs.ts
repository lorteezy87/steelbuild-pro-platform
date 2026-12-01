import { blobToBase64, closeDrawing, openDrawing, renderPage } from "./pdf";

/** Long edge of a sheet thumbnail. A 480 px JPEG of a drawing is about 20 to 60 KB. */
export const THUMB_EDGE = 480;

/** Shrink a page image to a thumbnail JPEG on a white background. */
export async function makeThumb(image: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(image);
  try {
    const k = Math.min(1, THUMB_EDGE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((resolve, reject) =>
      c.toBlob(
        b => (b ? resolve(b) : reject(new Error("Could not make a thumbnail"))),
        "image/jpeg",
        0.72
      )
    );
  } finally {
    bmp.close();
  }
}

/** The upload shape the server takes for a thumbnail. */
export async function thumbUpload(image: Blob, name: string) {
  const thumb = await makeThumb(image);
  return {
    fileName: `${name.replace(/[\\/:*?"<>|]+/g, "_")}-thumb.jpg`,
    mimeType: "image/jpeg",
    base64: await blobToBase64(thumb),
  };
}

/**
 * A thumbnail for a revision that has none yet: from its page image when it has one (small download),
 * otherwise by drawing the first page of its PDF.
 */
export async function thumbForRev(
  rev: { url: string | null; previewUrl: string | null },
  signal?: AbortSignal
): Promise<Blob> {
  const source = rev.previewUrl ?? rev.url;
  if (!source) throw new Error("No drawing on this revision");
  const response = await fetch(source, { credentials: "same-origin", signal });
  if (!response.ok)
    throw new Error(`Drawing not available (${response.status})`);
  const blob = await response.blob();
  if (rev.previewUrl) return makeThumb(blob);
  const src = await openDrawing(blob, "sheet.pdf");
  try {
    return await renderPage(src, 1, THUMB_EDGE);
  } finally {
    closeDrawing(src);
  }
}
