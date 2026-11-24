import { afterEach, describe, expect, it, vi } from "vitest";
import {
  elementChunks,
  largeImportWarning,
  uploadImport,
  validateImportFile,
} from "./upload";
import {
  IMPORT_ELEMENT_CHUNK,
  LARGE_IMPORT_WARN_BYTES,
  MAX_IMPORT_BYTES,
} from "@shared/modelImport";
class Xhr {
  static last: Xhr;
  upload: { onprogress?: (e: any) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 200;
  responseText = "";
  withCredentials = false;
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());
  constructor() {
    Xhr.last = this;
  }
}
const file = (name = "steel.IFC", size = 500) => ({ name, size }) as File;
afterEach(() => vi.unstubAllGlobals());
describe("import upload", () => {
  it("allows only IFC/GLB, rejects empty and oversize files, accepts the exact 150 MB limit", () => {
    for (const name of ["a.ifc", "a.IFC", "a.glb", "a.GLB"])
      expect(validateImportFile(file(name, MAX_IMPORT_BYTES))).toBeNull();
    for (const name of ["a.gltf", "a.ifczip", "a.ifc.exe", "no extension"])
      expect(validateImportFile(file(name))).toMatch(/Choose/);
    expect(validateImportFile(file("a.ifc", 0))).toMatch(/empty/);
    expect(validateImportFile(file("a.glb", MAX_IMPORT_BYTES + 1))).toMatch(
      /150 MB/
    );
    expect(largeImportWarning(LARGE_IMPORT_WARN_BYTES)).toBe(false);
    expect(largeImportWarning(LARGE_IMPORT_WARN_BYTES + 1)).toBe(true);
  });
  it("chunks indexes at the contract limit without dropping/duplicating elements or mutating the source", () => {
    const source = Array.from(
      { length: IMPORT_ELEMENT_CHUNK * 2 + 1 },
      (_, id) => ({ id })
    );
    const chunks = [...elementChunks(source)];
    expect(chunks.map(c => c.length)).toEqual([2000, 2000, 1]);
    expect(chunks.flat()).toEqual(source);
    expect(chunks[0]).not.toBe(source);
    expect([...elementChunks([])]).toEqual([]);
    expect([...elementChunks([1, 2, 3], 2)]).toEqual([[1, 2], [3]]);
    for (const size of [0, -1, 0.5, NaN, Infinity])
      expect(() => [...elementChunks(source, size)]).toThrow(/chunk/);
  });
  it("posts the raw file with credentials and encoded metadata, and publishes computable progress", async () => {
    vi.stubGlobal("XMLHttpRequest", Xhr);
    const progress = vi.fn(),
      f = file("a b.ifc");
    const task = uploadImport(f, 12, "  A & B  ", progress),
      xhr = Xhr.last;
    expect(xhr.open).toHaveBeenCalledWith(
      "POST",
      "/api/model-imports/upload?projectId=12&name=A+%26+B&fileName=a+b.ifc"
    );
    expect(xhr.withCredentials).toBe(true);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith(
      "Content-Type",
      "application/octet-stream"
    );
    expect(xhr.send).toHaveBeenCalledWith(f);
    xhr.upload.onprogress?.({ lengthComputable: false });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    expect(progress).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(25);
    xhr.responseText = JSON.stringify({ import: { id: 8, format: "ifc" } });
    xhr.onload?.();
    expect(await task.promise).toMatchObject({ id: 8 });
  });
  it("rejects invalid files before any request is sent", async () => {
    vi.stubGlobal("XMLHttpRequest", Xhr);
    const task = uploadImport(file("a.pdf"), 1, "a", vi.fn());
    await expect(task.promise).rejects.toThrow(/Choose/);
    expect(Xhr.last.open).not.toHaveBeenCalled();
    expect(Xhr.last.send).not.toHaveBeenCalled();
  });
  it.each([
    [403, "permission"],
    [413, "large"],
    [415, "wrong or damaged"],
    [501, "not available"],
  ])("reports a clear HTTP %s failure", async (status, message) => {
    vi.stubGlobal("XMLHttpRequest", Xhr);
    const task = uploadImport(file(), 1, "a", vi.fn());
    Xhr.last.status = status;
    Xhr.last.responseText = "not JSON";
    Xhr.last.onload?.();
    await expect(task.promise).rejects.toThrow(message);
  });
  it("uses the server's damage message and rejects network failures/cancellation", async () => {
    vi.stubGlobal("XMLHttpRequest", Xhr);
    const damaged = uploadImport(file(), 1, "a", vi.fn());
    Xhr.last.status = 415;
    Xhr.last.responseText = JSON.stringify({ error: "IFC end marker missing" });
    Xhr.last.onload?.();
    await expect(damaged.promise).rejects.toThrow(/end marker/);
    const failed = uploadImport(file(), 1, "a", vi.fn());
    Xhr.last.onerror?.();
    await expect(failed.promise).rejects.toThrow(/interrupted/);
    const task = uploadImport(file(), 1, "a", vi.fn());
    task.cancel();
    await expect(task.promise).rejects.toMatchObject({ name: "AbortError" });
  });
});
