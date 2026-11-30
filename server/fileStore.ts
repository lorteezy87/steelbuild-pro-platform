import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

/**
 * Object storage for uploaded files (drawings, photos, documents, models, receipts, logos).
 *
 * With FILES_S3_* set, a shared-hosting server keeps every company's files in one S3-compatible bucket
 * under `companies/<company id>/<key>` instead of on its own disk, so any number of app processes can
 * serve them. Nothing here decides who may read a file: callers authorize against the company's
 * database first, exactly as they did for disk, and the bucket is never public and never linked to.
 *
 * Unset, nothing changes: files stay on the disk volume.
 */
export type FileStoreConfig = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

const NAMES = [
  "FILES_S3_ENDPOINT",
  "FILES_S3_BUCKET",
  "FILES_S3_ACCESS_KEY_ID",
  "FILES_S3_SECRET_ACCESS_KEY",
] as const;

/** The settings, or null when object storage is off. A half-filled configuration stops the boot. */
export function fileStoreConfig(
  env: NodeJS.ProcessEnv = process.env
): FileStoreConfig | null {
  if (NAMES.every(n => !env[n]?.trim())) return null;
  const missing = NAMES.filter(n => !env[n]?.trim());
  if (missing.length)
    throw new Error(
      `File storage is partially configured; missing ${missing.join(", ")}`
    );
  const endpoint = new URL(env.FILES_S3_ENDPOINT!.trim());
  if (
    endpoint.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(endpoint.hostname)
  )
    throw new Error("FILES_S3_ENDPOINT must use https");
  const bucket = env.FILES_S3_BUCKET!.trim();
  // The backup bucket holds encrypted archives under its own retention; live files must not share it.
  if (env.BACKUP_S3_BUCKET?.trim() === bucket)
    throw new Error(
      "FILES_S3_BUCKET must be a different bucket from BACKUP_S3_BUCKET"
    );
  return {
    endpoint: endpoint.origin,
    bucket,
    accessKeyId: env.FILES_S3_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.FILES_S3_SECRET_ACCESS_KEY!.trim(),
  };
}

export type FileStore = ReturnType<typeof createFileStore>;

const COMPANY = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Where one company's file lives in the bucket. Both parts are checked by the callers and again here. */
export function objectKey(companyId: string, key: string) {
  if (!COMPANY.test(companyId)) throw new Error("Invalid company for storage");
  if (
    !key ||
    key.startsWith("/") ||
    key.includes("\\") ||
    key.split("/").some(p => !p || p === "." || p === "..")
  )
    throw new Error("Invalid storage key");
  return `companies/${companyId}/${key}`;
}

const missing = (error: unknown) => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e?.name === "NoSuchKey" ||
    e?.name === "NotFound" ||
    e?.$metadata?.httpStatusCode === 404
  );
};

export class FileExistsError extends Error {
  code = "EEXIST";
  constructor(key: string) {
    super(`A file is already stored as ${key}`);
  }
}

export function createFileStore(config: FileStoreConfig) {
  const client = new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    forcePathStyle: true,
    // R2 and other S3-compatible stores: send plain bodies, not aws-chunked checksum framing.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  const Bucket = config.bucket;

  /** Size in bytes, or null when there is no such file. */
  async function size(companyId: string, key: string) {
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket, Key: objectKey(companyId, key) })
      );
      return head.ContentLength ?? 0;
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  /**
   * Store a new file. Stored files are never replaced: an existing key is an error, as it was on disk.
   * (Keys carry a random suffix, so this is a guard against a bug, not something callers ever hit.)
   */
  async function put(
    companyId: string,
    key: string,
    data: Buffer | Uint8Array | string
  ) {
    if ((await size(companyId, key)) !== null) throw new FileExistsError(key);
    const body = typeof data === "string" ? Buffer.from(data) : data;
    await client.send(
      new PutObjectCommand({
        Bucket,
        Key: objectKey(companyId, key),
        Body: body,
        ContentLength: body.byteLength,
      })
    );
  }

  /** The file as a stream with its size, or null when there is no such file. */
  async function get(companyId: string, key: string) {
    try {
      const got = await client.send(
        new GetObjectCommand({ Bucket, Key: objectKey(companyId, key) })
      );
      if (!got.Body) return null;
      return { body: got.Body as Readable, size: got.ContentLength ?? 0 };
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  /** Every file a company has in the bucket, as keys relative to the company. */
  async function list(companyId: string) {
    const Prefix = objectKey(companyId, "x").slice(0, -1);
    const found: { key: string; size: number }[] = [];
    let ContinuationToken: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken })
      );
      for (const o of page.Contents ?? [])
        if (o.Key)
          found.push({ key: o.Key.slice(Prefix.length), size: o.Size ?? 0 });
      ContinuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (ContinuationToken);
    return found;
  }

  return { size, put, get, list, client, bucket: Bucket };
}

let cached: { config: FileStoreConfig; store: FileStore } | null = null;

/** The store for this process, or null when files live on disk. */
export function fileStore(env: NodeJS.ProcessEnv = process.env) {
  const config = fileStoreConfig(env);
  if (!config) return null;
  if (
    !cached ||
    (Object.keys(config) as (keyof FileStoreConfig)[]).some(
      k => cached!.config[k] !== config[k]
    )
  )
    cached = { config, store: createFileStore(config) };
  return cached.store;
}

/** Every regular file under a folder, as forward-slash keys. Symbolic links are never followed. */
export async function filesUnder(root: string) {
  const found: { key: string; size: number }[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(
      () => []
    )) {
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), key);
      else if (entry.isFile())
        found.push({
          key,
          size: (await stat(path.join(dir, entry.name))).size,
        });
    }
  };
  await walk(root, "");
  return found;
}

export type CopyResult = {
  copied: number;
  bytes: number;
  /** Already in the bucket with the same size. */
  present: number;
  /** In the bucket with a different size than on disk; left alone and reported. */
  conflicts: string[];
  /** Names the bucket layout cannot hold; left on disk and reported. */
  skipped: string[];
};

/**
 * Copy a company's files from its disk folder into the bucket. Safe to run again: a file already
 * there with the same size is skipped, and nothing on disk is changed or removed. Each upload is
 * read back by size before it counts.
 */
export async function copyDiskToStore(
  store: FileStore,
  companyId: string,
  storageRoot: string,
  log: (line: string) => void = () => {}
): Promise<CopyResult> {
  const result: CopyResult = {
    copied: 0,
    bytes: 0,
    present: 0,
    conflicts: [],
    skipped: [],
  };
  const inBucket = new Map(
    (await store.list(companyId)).map(o => [o.key, o.size])
  );
  for (const file of await filesUnder(storageRoot)) {
    try {
      objectKey(companyId, file.key);
    } catch {
      result.skipped.push(file.key);
      continue;
    }
    const existing = inBucket.get(file.key);
    if (existing === file.size) {
      result.present++;
      continue;
    }
    if (existing !== undefined) {
      result.conflicts.push(file.key);
      continue;
    }
    await store.client.send(
      new PutObjectCommand({
        Bucket: store.bucket,
        Key: objectKey(companyId, file.key),
        Body: createReadStream(path.join(storageRoot, file.key)),
        ContentLength: file.size,
      })
    );
    if ((await store.size(companyId, file.key)) !== file.size)
      throw new Error(`Upload was incomplete: ${file.key}`);
    result.copied++;
    result.bytes += file.size;
    if (result.copied % 100 === 0) log(`  ${result.copied} files copied…`);
  }
  return result;
}

/**
 * Write a company's bucket files into a folder (for the backup archive). Files already in the folder
 * are kept, so the caller can start from the disk copy and add what only the bucket has.
 */
export async function copyStoreToDisk(
  store: FileStore,
  companyId: string,
  target: string
) {
  let written = 0;
  for (const object of await store.list(companyId)) {
    const to = path.join(target, ...object.key.split("/"));
    const existing = await stat(to).catch(() => null);
    if (existing?.isFile() && existing.size === object.size) continue;
    const got = await store.get(companyId, object.key);
    if (!got) continue;
    await mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    await writeFile(to, got.body, { mode: 0o600 });
    written++;
  }
  return written;
}

/**
 * Read-only: which of a company's disk files the bucket does not hold with the same size. Used
 * before a disk volume is removed, to prove nothing lives only on it.
 */
export async function compareDiskToStore(
  store: Pick<FileStore, "list">,
  companyId: string,
  storageRoot: string
) {
  const inBucket = new Map(
    (await store.list(companyId)).map(o => [o.key, o.size])
  );
  const onDisk = await filesUnder(storageRoot);
  const missing: string[] = [];
  const differs: string[] = [];
  for (const file of onDisk) {
    const size = inBucket.get(file.key);
    if (size === undefined) missing.push(file.key);
    else if (size !== file.size) differs.push(file.key);
  }
  return { onDisk: onDisk.length, inBucket: inBucket.size, missing, differs };
}
