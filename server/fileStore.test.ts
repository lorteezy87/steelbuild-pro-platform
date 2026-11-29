import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  copyDiskToStore,
  copyStoreToDisk,
  createFileStore,
  FileExistsError,
  fileStoreConfig,
  objectKey,
  type FileStore,
} from "./fileStore";
import {
  privateStorageBytes,
  privateStoragePut,
  privateStorageResponse,
} from "./privateStorage";
import { runWithTenant, type Tenant } from "./tenancy";

/** A stand-in for the bucket: just enough of the S3 protocol for put, head, get and list. */
const bucket = new Map<string, Buffer>();
let server: Server;
let endpoint: string;
let store: FileStore;
let work: string;
const saved = { ...process.env };

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const key = decodeURIComponent(url.pathname.replace(/^\/files\/?/, ""));
    const chunks: Buffer[] = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      if (req.method === "PUT") {
        bucket.set(key, Buffer.concat(chunks));
        return void res.writeHead(200, { ETag: '"x"' }).end();
      }
      if (req.method === "GET" && !key) {
        const prefix = url.searchParams.get("prefix") ?? "";
        const items = [...bucket.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(
            ([k, v]) =>
              `<Contents><Key>${k}</Key><Size>${v.length}</Size></Contents>`
          )
          .join("");
        return void res
          .writeHead(200, { "content-type": "application/xml" })
          .end(
            `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`
          );
      }
      const found = bucket.get(key);
      if (!found) return void res.writeHead(404).end();
      res.writeHead(200, { "content-length": String(found.length) });
      res.end(req.method === "HEAD" ? undefined : found);
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  store = createFileStore({
    endpoint,
    bucket: "files",
    accessKeyId: "id",
    secretAccessKey: "secret",
  });
  work = await mkdtemp(path.join(tmpdir(), "filestore-"));
});
afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  await rm(work, { recursive: true, force: true });
  for (const key of Object.keys(process.env))
    if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});
beforeEach(() => {
  bucket.clear();
  for (const key of Object.keys(process.env))
    if (key.startsWith("FILES_S3_")) delete process.env[key];
});

const settings = () => ({
  FILES_S3_ENDPOINT: endpoint,
  FILES_S3_BUCKET: "files",
  FILES_S3_ACCESS_KEY_ID: "id",
  FILES_S3_SECRET_ACCESS_KEY: "secret",
});
const tenant = (id: string, storageRoot: string): Tenant => ({
  id,
  hosts: [`${id}.example.test`],
  databaseUrl: "mysql://unused",
  storageRoot,
  env: {},
});
const text = async (response: Response) =>
  Buffer.from(await response.arrayBuffer()).toString("utf8");

describe("object storage settings", () => {
  it("is off when unset and refuses a half-filled or unsafe configuration", () => {
    expect(fileStoreConfig({})).toBeNull();
    expect(() => fileStoreConfig({ FILES_S3_BUCKET: "files" })).toThrow(
      /partially configured/
    );
    expect(() =>
      fileStoreConfig({
        ...settings(),
        FILES_S3_ENDPOINT: "http://files.example",
      })
    ).toThrow(/https/);
    // Live files and backup archives never share a bucket.
    expect(() =>
      fileStoreConfig({ ...settings(), BACKUP_S3_BUCKET: "files" })
    ).toThrow(/different bucket/);
    expect(fileStoreConfig(settings())?.bucket).toBe("files");
  });

  it("keeps every company under its own prefix and rejects keys that could leave it", () => {
    expect(objectKey("acme", "drawings/7/s1.pdf")).toBe(
      "companies/acme/drawings/7/s1.pdf"
    );
    for (const key of ["", "/x", "a/../b", "a//b", "a\\b", "./a"])
      expect(() => objectKey("acme", key)).toThrow();
    for (const company of ["", "Acme", "a/b", "../x", "a.b"])
      expect(() => objectKey(company, "x")).toThrow();
  });
});

describe("the object store", () => {
  it("stores, sizes, reads and lists a company's files, and never replaces one", async () => {
    await store.put("acme", "documents/3/spec.txt", "section 05 12 00");
    expect(await store.size("acme", "documents/3/spec.txt")).toBe(16);
    expect(await store.size("acme", "documents/3/none.txt")).toBeNull();
    const got = await store.get("acme", "documents/3/spec.txt");
    expect(got?.size).toBe(16);
    const chunks: Buffer[] = [];
    for await (const chunk of got!.body) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("section 05 12 00");
    expect(await store.get("acme", "documents/3/none.txt")).toBeNull();
    await expect(
      store.put("acme", "documents/3/spec.txt", "replacement")
    ).rejects.toBeInstanceOf(FileExistsError);
    // Another company sees none of it.
    expect(await store.list("acme")).toEqual([
      { key: "documents/3/spec.txt", size: 16 },
    ]);
    expect(await store.list("other")).toEqual([]);
    expect(await store.get("other", "documents/3/spec.txt")).toBeNull();
  });
});

describe("company files with object storage on", () => {
  it("writes new files to the bucket and still serves the ones left on disk", async () => {
    const root = path.join(work, "acme-a");
    await mkdir(path.join(root, "drawings"), { recursive: true });
    await writeFile(path.join(root, "drawings", "old.pdf"), "uploaded before");
    Object.assign(process.env, settings());
    await runWithTenant(tenant("acme", root), async () => {
      await privateStoragePut("drawings/new.pdf", "uploaded after");
      // The new file is in the bucket under the company, and not on disk.
      expect(bucket.get("companies/acme/drawings/new.pdf")?.toString()).toBe(
        "uploaded after"
      );
      await expect(
        readFile(path.join(root, "drawings", "new.pdf"))
      ).rejects.toThrow();
      expect(await text(await privateStorageResponse("drawings/new.pdf"))).toBe(
        "uploaded after"
      );
      // A file from before the switch is read from disk until it is copied across.
      expect(await text(await privateStorageResponse("drawings/old.pdf"))).toBe(
        "uploaded before"
      );
      await expect(
        privateStorageResponse("drawings/missing.pdf")
      ).rejects.toThrow();
      await expect(privateStoragePut("../escape.txt", "x")).rejects.toThrow(
        /Invalid storage key/
      );
    });
    // A different company cannot read it through its own scope.
    await runWithTenant(tenant("other", path.join(work, "other-a")), () =>
      expect(privateStorageResponse("drawings/new.pdf")).rejects.toThrow()
    );
  });

  it("gives whole-file readers the bytes, the size alone when too large, or nothing", async () => {
    Object.assign(process.env, settings());
    await runWithTenant(tenant("acme", path.join(work, "acme-b")), async () => {
      await privateStoragePut("documents/letter.txt", "twelve chars");
      expect(await privateStorageBytes("documents/letter.txt", 100)).toEqual({
        size: 12,
        data: Buffer.from("twelve chars"),
      });
      expect(await privateStorageBytes("documents/letter.txt", 5)).toEqual({
        size: 12,
        data: null,
      });
      expect(await privateStorageBytes("documents/none.txt", 100)).toBeNull();
    });
  });

  it("without the settings, behaves exactly as before: disk only", async () => {
    const root = path.join(work, "acme-c");
    await runWithTenant(tenant("acme", root), async () => {
      await privateStoragePut("photos/a.jpg", "on disk");
      expect(await readFile(path.join(root, "photos", "a.jpg"), "utf8")).toBe(
        "on disk"
      );
      expect(await text(await privateStorageResponse("photos/a.jpg"))).toBe(
        "on disk"
      );
    });
    expect(bucket.size).toBe(0);
  });
});

describe("moving files between disk and bucket", () => {
  it("copies disk files up once, reports a size mismatch, and can be run again", async () => {
    const root = path.join(work, "acme-d");
    await mkdir(path.join(root, "drawings", "9"), { recursive: true });
    await writeFile(path.join(root, "drawings", "9", "e201.pdf"), "erection");
    await writeFile(path.join(root, "drawings", "9", "s501.pdf"), "stair");
    await writeFile(path.join(root, "logo.png"), "logo");
    bucket.set("companies/acme/logo.png", Buffer.from("a different logo"));

    const first = await copyDiskToStore(store, "acme", root);
    expect(first).toMatchObject({ copied: 2, bytes: 13, present: 0 });
    expect(first.conflicts).toEqual(["logo.png"]);
    expect(bucket.get("companies/acme/drawings/9/e201.pdf")?.toString()).toBe(
      "erection"
    );
    // The mismatched file was left alone, and nothing on disk changed.
    expect(bucket.get("companies/acme/logo.png")?.toString()).toBe(
      "a different logo"
    );
    expect(await readFile(path.join(root, "logo.png"), "utf8")).toBe("logo");

    const second = await copyDiskToStore(store, "acme", root);
    expect(second).toMatchObject({ copied: 0, present: 2 });
  });

  it("brings bucket files down for the backup without touching what is already there", async () => {
    const target = path.join(work, "acme-e");
    await mkdir(path.join(target, "photos"), { recursive: true });
    await writeFile(path.join(target, "photos", "kept.jpg"), "disk copy");
    await store.put("acme", "photos/kept.jpg", "disk copy");
    await store.put("acme", "photos/new.jpg", "only in bucket");
    await store.put("other", "photos/theirs.jpg", "another company");

    expect(await copyStoreToDisk(store, "acme", target)).toBe(1);
    expect(await readFile(path.join(target, "photos", "new.jpg"), "utf8")).toBe(
      "only in bucket"
    );
    await expect(
      readFile(path.join(target, "photos", "theirs.jpg"))
    ).rejects.toThrow();
    expect(await copyStoreToDisk(store, "acme", target)).toBe(0);
  });
});
