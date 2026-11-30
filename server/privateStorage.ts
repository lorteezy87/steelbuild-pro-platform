import path from "node:path";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { Readable } from "node:stream";
import { diskless } from "./diskless";
import { fileStore } from "./fileStore";
import { requireTenant } from "./tenancy";

export function privateStoragePath(key: string): string {
  if (
    !key ||
    key.includes("\\") ||
    /[:%\x00-\x1f]/.test(key) ||
    key
      .split("/")
      .some(p => !p || p === "." || p === ".." || /[. ]$/.test(p)) ||
    path.isAbsolute(key)
  )
    throw new Error("Invalid storage key");
  const root = path.resolve(requireTenant().storageRoot);
  const target = path.resolve(root, key);
  if (!target.startsWith(root + path.sep))
    throw new Error("Invalid storage key");
  return target;
}

// Reject symlinks/junctions in every component, including the configured root.
// Tenant roots are provisioned by the operator and must not be writable by untrusted OS users.
async function checkedPath(key: string, writing: boolean) {
  const target = privateStoragePath(key);
  const root = path.resolve(requireTenant().storageRoot);
  if (writing) await mkdir(root, { recursive: true, mode: 0o700 });
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
    throw new Error("Invalid private storage root");
  const canonicalRoot = await realpath(root);
  const segments = key.split("/");
  let cursor = root;
  for (const part of segments.slice(0, -1)) {
    cursor = path.join(cursor, part);
    if (writing)
      await mkdir(cursor, { mode: 0o700 }).catch(e => {
        if (e.code !== "EEXIST") throw e;
      });
    const info = await lstat(cursor);
    if (info.isSymbolicLink() || !info.isDirectory())
      throw new Error("Invalid storage directory");
    if (!(await realpath(cursor)).startsWith(canonicalRoot + path.sep))
      throw new Error("Invalid storage directory");
  }
  const info = await lstat(target).catch(e => {
    if (writing && e.code === "ENOENT") return null;
    throw e;
  });
  if (info && (info.isSymbolicLink() || !info.isFile()))
    throw new Error("Invalid storage file");
  return target;
}
export async function privateStoragePut(
  key: string,
  data: Buffer | Uint8Array | string
) {
  // The key rules are the same wherever the bytes end up.
  privateStoragePath(key);
  const store = fileStore();
  if (store) return void (await store.put(requireTenant().id, key, data));
  const file = await open(await checkedPath(key, true), "wx", 0o600);
  try {
    await file.writeFile(data);
  } finally {
    await file.close();
  }
}

async function diskResponse(key: string): Promise<Response> {
  const file = await open(await checkedPath(key, false), "r");
  try {
    const stat = await file.stat();
    return new Response(
      Readable.toWeb(file.createReadStream()) as ReadableStream,
      { headers: { "Content-Length": String(stat.size) } }
    );
  } catch (error) {
    await file.close();
    throw error;
  }
}

/**
 * Internal callers must authorize the DB file row before opening its private bytes.
 *
 * With object storage on, the bucket is read first. A file that is not there yet (uploaded before the
 * switch and not copied across, or restored from a backup onto disk) is read from disk, so turning
 * object storage on never makes an existing file disappear. With DISKLESS on there is no disk copy to
 * fall back to (see diskless.ts), so a file missing from the bucket is simply not found.
 */
export async function privateStorageResponse(key: string): Promise<Response> {
  privateStoragePath(key);
  const store = fileStore();
  if (store) {
    const got = await store.get(requireTenant().id, key);
    if (got)
      return new Response(Readable.toWeb(got.body) as ReadableStream, {
        headers: { "Content-Length": String(got.size) },
      });
    // No shared disk: a copy on this process's own disk would be invisible to the others.
    if (diskless())
      throw Object.assign(new Error("File not found"), { code: "ENOENT" });
  }
  return diskResponse(key);
}

/**
 * A stored file's bytes, for readers that need the whole file in memory (the assistant reading a
 * drawing's text). Returns the size alone when the file is larger than `maxBytes`, and null when
 * there is no such file. The same authorization rule applies as for privateStorageResponse.
 */
export async function privateStorageBytes(
  key: string,
  maxBytes: number
): Promise<{ size: number; data: Buffer | null } | null> {
  let response: Response;
  try {
    response = await privateStorageResponse(key);
  } catch {
    return null;
  }
  const size = Number(response.headers.get("content-length") ?? 0);
  if (size > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return { size, data: null };
  }
  return { size, data: Buffer.from(await response.arrayBuffer()) };
}

/** Legacy external branding must never make a tenant page load a remote asset. */
export function privateCompanyLogoUrl(value: unknown): string {
  try {
    if (
      typeof value !== "string" ||
      !/^\/manus-storage\/company\/logo_[A-Za-z0-9_.-]+\.(png|jpe?g|webp)$/i.test(
        value
      )
    )
      return "";
    privateStoragePath(value.slice("/manus-storage/".length));
    return value;
  } catch {
    return "";
  }
}
