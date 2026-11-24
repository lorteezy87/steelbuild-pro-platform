import {
  formatFromFileName,
  MAX_IMPORT_BYTES,
  LARGE_IMPORT_WARN_BYTES,
  IMPORT_ELEMENT_CHUNK,
} from "@shared/modelImport";
import type { ModelImportRow } from "../../../../../server/routers/modelImports";

export function validateImportFile(
  file: Pick<File, "name" | "size">
): string | null {
  if (!formatFromFileName(file.name)) return "Choose an .ifc or .glb file.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_IMPORT_BYTES)
    return "This file is too large. The limit is 150 MB per model.";
  return null;
}
export const largeImportWarning = (size: number) =>
  size > LARGE_IMPORT_WARN_BYTES;
export function* elementChunks<T>(
  elements: readonly T[],
  size = IMPORT_ELEMENT_CHUNK
): Generator<T[]> {
  if (!Number.isInteger(size) || size < 1)
    throw new Error("Invalid chunk size");
  for (let i = 0; i < elements.length; i += size)
    yield elements.slice(i, i + size);
}
export function uploadImport(
  file: File,
  projectId: number,
  name: string,
  progress: (percent: number) => void
) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<ModelImportRow>((resolve, reject) => {
    const invalid = validateImportFile(file);
    if (invalid) return reject(new Error(invalid));
    const query = new URLSearchParams({
      projectId: String(projectId),
      name: name.trim(),
      fileName: file.name,
    });
    xhr.open("POST", `/api/model-imports/upload?${query}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) progress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () =>
      reject(
        new Error("Upload interrupted. Check your connection and try again.")
      );
    xhr.onabort = () =>
      reject(new DOMException("Upload cancelled", "AbortError"));
    xhr.onload = () => {
      let data: { import?: ModelImportRow; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* clear fallback for non-JSON responses */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data.import)
        resolve(data.import);
      else
        reject(
          new Error(
            data.error ||
              (xhr.status === 413
                ? "This file is too large (150 MB maximum)."
                : xhr.status === 403
                  ? "You do not have permission to upload models for this job."
                  : xhr.status === 501
                    ? "Model import is not available yet."
                    : `Model upload failed (${xhr.status}). The file may be wrong or damaged.`)
          )
        );
    };
    xhr.send(file);
  });
  return { promise, cancel: () => xhr.abort() };
}
