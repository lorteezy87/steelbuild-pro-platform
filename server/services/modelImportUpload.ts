import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
import {
  MAX_IMPORT_BYTES,
  detectImportFormat,
  ifcSchemaSupported,
  type DetectedFormat,
  type ImportFormat,
} from "@shared/modelImport";

export class ImportFileError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
/**
 * storagePut accepts only complete buffers, so each upload holds its whole body in memory until the
 * storage PUT completes. Bound the TOTAL buffered bytes (not just the count) so the default-size
 * published container cannot be exhausted: one maximum-size model at a time, or several small ones.
 */
export const UPLOAD_BUFFER_BUDGET = MAX_IMPORT_BYTES + 10 * 1024 * 1024;
export const MAX_CONCURRENT_UPLOADS = 4;
let activeUploads = 0;
let activeBytes = 0;
/** Reserve `bytes` (the declared Content-Length) through the storage PUT; returns an idempotent release. */
export function acquireImportUpload(
  bytes: number = MAX_IMPORT_BYTES
): () => void {
  const size = Math.max(0, Math.min(bytes, MAX_IMPORT_BYTES));
  if (activeUploads >= MAX_CONCURRENT_UPLOADS)
    throw new ImportFileError(
      503,
      "Several model uploads are already in progress. Please wait and try again."
    );
  if (activeUploads > 0 && activeBytes + size > UPLOAD_BUFFER_BUDGET)
    throw new ImportFileError(
      503,
      "Another large model upload is in progress. Please wait for it to finish and try again."
    );
  activeUploads++;
  activeBytes += size;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      activeUploads--;
      activeBytes -= size;
    }
  };
}
export function importContentLength(value: string | undefined): number {
  if (!value || !/^\d+$/.test(value))
    throw new ImportFileError(
      400,
      "Content-Length is required and must be a positive number of bytes"
    );
  const length = Number(value);
  if (!Number.isSafeInteger(length) || length > MAX_IMPORT_BYTES)
    throw new ImportFileError(413, "Model files must be 150 MB or smaller");
  if (length < 1) throw new ImportFileError(400, "The model file is empty");
  return length;
}
export function safeImportFileName(name: string): string {
  return (
    name
      .replace(/\\/g, "/")
      .split("/")
      .pop()!
      .replace(/[\u0000-\u001f\u007f]/g, "_")
      .slice(0, 255) || "model"
  );
}
export const importContentType = (format: string) =>
  format === "glb" ? "model/gltf-binary" : "application/x-step";
function sniff(head: Uint8Array, format: ImportFormat): DetectedFormat {
  const found = detectImportFormat(head);
  if (!found || found.format !== format)
    throw new ImportFileError(
      415,
      "The file contents do not match its .ifc or .glb extension, or the model format is unsupported"
    );
  if (found.format === "ifc" && !ifcSchemaSupported(found.schema))
    throw new ImportFileError(
      415,
      `Unsupported IFC schema ${found.schema}. Use IFC2X3, IFC4 or IFC4X3.`
    );
  return found;
}
/** One allocation (no Buffer.concat copy); count/hash incrementally, never beyond declared size. */
export async function readImportUpload(
  stream: Readable,
  length: number,
  format: ImportFormat
) {
  // Defense in depth for callers other than the HTTP route.
  importContentLength(String(length));
  const bytes = Buffer.allocUnsafe(length);
  const hash = createHash("sha256");
  let received = 0,
    detected: DetectedFormat | undefined;
  try {
    for await (const value of stream.iterator({ destroyOnReturn: false })) {
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      if (
        received + chunk.length > MAX_IMPORT_BYTES ||
        received + chunk.length > length
      )
        throw new ImportFileError(
          413,
          "The model upload exceeded its declared Content-Length or the 150 MB limit"
        );
      chunk.copy(bytes, received);
      received += chunk.length;
      hash.update(chunk);
      if (!detected && received >= Math.min(length, 65536))
        detected = sniff(bytes.subarray(0, Math.min(received, 65536)), format);
    }
    if (received !== length)
      throw new ImportFileError(
        400,
        "The model upload was incomplete. Please upload the file again."
      );
    detected ??= sniff(bytes.subarray(0, Math.min(received, 65536)), format);
    if (format === "glb") {
      if (length < 20 || bytes.readUInt32LE(8) !== length || length % 4 !== 0)
        throw new ImportFileError(
          415,
          "Damaged GLB file: the binary header length is invalid"
        );
      let offset = 12;
      while (offset < length) {
        if (offset + 8 > length)
          throw new ImportFileError(415, "Damaged GLB chunk header");
        const size = bytes.readUInt32LE(offset),
          kind = bytes.readUInt32LE(offset + 4);
        if (
          size % 4 !== 0 ||
          offset + 8 + size > length ||
          (offset === 12 && kind !== 0x4e4f534a)
        )
          throw new ImportFileError(
            415,
            "Damaged GLB chunk length or missing JSON chunk"
          );
        if (offset === 12) {
          try {
            const json = JSON.parse(
              bytes.toString("utf8", offset + 8, offset + 8 + size)
            );
            if (json?.asset?.version !== "2.0") throw new Error("Not glTF 2.0");
          } catch {
            throw new ImportFileError(
              415,
              "Damaged GLB JSON or unsupported glTF version (use 2.0)"
            );
          }
        }
        offset += 8 + size;
      }
    } else if (
      !/END-ISO-10303-21;\s*$/i.test(
        bytes.toString("latin1", Math.max(0, length - 1024))
      )
    ) {
      throw new ImportFileError(
        415,
        "Damaged or incomplete IFC file: the STEP end marker is missing"
      );
    }
    return { bytes, sha256: hash.digest("hex"), detected };
  } catch (error) {
    stream.pause();
    throw error;
  }
}
