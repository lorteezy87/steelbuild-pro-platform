import { authFetch } from "@/lib/authFetch";

/** Loads a stored preview image through the signed-in fetch; aborting the signal cancels it. */
export async function loadImage(url: string, signal: AbortSignal) {
  const response = await authFetch(url, { signal });
  if (!response.ok)
    throw new Error(`Could not load the drawing (${response.status})`);
  const blob = await response.blob();
  signal.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  const im = new Image();
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<HTMLImageElement>((res, rej) => {
      onAbort = () => {
        im.src = "";
        rej(new DOMException("Image load cancelled", "AbortError"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      im.onload = () => res(im);
      im.onerror = () => rej(new Error("Image did not load"));
      im.src = objectUrl;
    });
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
    im.onload = im.onerror = null;
    // Once decoded the canvas can use the image without keeping its blob URL alive.
    // Errors, navigation and unmount cancellation all pass through this cleanup too.
    URL.revokeObjectURL(objectUrl);
  }
}
