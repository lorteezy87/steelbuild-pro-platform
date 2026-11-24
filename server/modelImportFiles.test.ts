import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { Readable, Writable } from "node:stream";
import type { Express, Request, Response } from "express";
// The real sign-in check rejects with this error; any other error means it could not run (503).
import { ForbiddenError } from "../shared/_core/errors";
import { modelImports } from "../drizzle/schema";
import { MAX_IMPORT_BYTES } from "../shared/modelImport";
import { ImportFixture, storedImport } from "./modelImports.fixture.test";
import {
  acquireImportUpload,
  importContentLength,
  readImportUpload,
} from "./services/modelImportUpload";
const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  authenticate: vi.fn(),
  access: vi.fn(),
  storagePut: vi.fn(),
  signedUrl: vi.fn(),
  log: vi.fn(),
}));
vi.mock("./db", () => ({ db: mocks.db }));
vi.mock("./_core/sdk", () => ({
  sdk: { authenticateRequest: mocks.authenticate },
}));
vi.mock("./security/guard", () => ({ requireJobModule: mocks.access }));
vi.mock("./storage", () => ({
  storagePut: mocks.storagePut,
  storageGetSignedUrl: mocks.signedUrl,
}));
vi.mock("./services/events", () => ({ logActivity: mocks.log }));
import { importFileUrl, registerModelImportFiles } from "./modelImportFiles";
type Handler = (req: Request, res: Response) => Promise<void>;
let upload: Handler, download: Handler, fixture: ImportFixture;
class Sink extends Writable {
  statusCode = 200;
  headersSent = false;
  headers: Record<string, string> = {};
  chunks: Buffer[] = [];
  onFirstWrite?: () => void;
  _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (e?: Error | null) => void
  ) {
    this.headersSent = true;
    this.chunks.push(Buffer.from(chunk));
    const hook = this.onFirstWrite;
    this.onFirstWrite = undefined;
    hook?.();
    done();
  }
  set(name: string | Record<string, string>, value?: string) {
    if (typeof name === "string") this.headers[name.toLowerCase()] = value!;
    else
      for (const [key, val] of Object.entries(name))
        this.headers[key.toLowerCase()] = val;
    return this;
  }
  removeHeader(name: string) {
    delete this.headers[name.toLowerCase()];
  }
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  json(value: unknown) {
    this.end(JSON.stringify(value));
    return this;
  }
  get body() {
    return Buffer.concat(this.chunks);
  }
  get data() {
    return JSON.parse(this.body.toString());
  }
}
function ifc(schema = "IFC4") {
  return Buffer.from(
    `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('${schema}'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`
  );
}
function glb() {
  let json = JSON.stringify({ asset: { version: "2.0" }, scenes: [] });
  while (json.length % 4) json += " ";
  const bytes = Buffer.alloc(20 + json.length);
  bytes.write("glTF");
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(json.length, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.write(json, 20);
  return bytes;
}
function request(
  bytes = ifc(),
  query: Record<string, unknown> = {},
  headers: Record<string, string | undefined> = {}
) {
  const req = Readable.from([bytes]) as unknown as Request;
  req.query = {
    projectId: "1",
    name: "Frame",
    fileName: "frame.ifc",
    ...query,
  } as Request["query"];
  req.headers = { "content-length": String(bytes.length), ...headers };
  req.params = { id: "10" };
  req.get = ((key: string) => req.headers[key.toLowerCase()]) as Request["get"];
  req.complete = true;
  return req;
}
const callUpload = async (req = request(), sink = new Sink()) => {
  await upload(req, sink as unknown as Response);
  return sink;
};
const callDownload = async (req = request(), sink = new Sink()) => {
  await download(req, sink as unknown as Response);
  return sink;
};
beforeEach(() => {
  vi.clearAllMocks();
  fixture = new ImportFixture();
  mocks.db.mockResolvedValue(fixture.connection());
  mocks.authenticate.mockResolvedValue({
    id: 1,
    name: "Fixture user",
    isActive: true,
    accessType: "full",
  });
  mocks.access.mockResolvedValue(undefined);
  mocks.storagePut.mockResolvedValue({
    key: "projects/1/model-imports/random.ifc",
    url: "/not-exposed",
  });
  mocks.signedUrl.mockResolvedValue("https://storage.example/fixture");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation(
        async () =>
          new globalThis.Response(ifc(), {
            headers: { "content-length": String(ifc().length) },
          })
      )
  );
  registerModelImportFiles({
    post: (_path: string, handler: Handler) => {
      upload = handler;
    },
    get: (_path: string, handler: Handler) => {
      download = handler;
    },
  } as unknown as Express);
});
afterEach(() => vi.unstubAllGlobals());

describe("raw model-upload route", () => {
  it("creates a processing IFC row with hash, default transform, and a random project-scoped storage key", async () => {
    const bytes = ifc();
    const sink = await callUpload(
      request(bytes, { fileName: "../../private/frame.ifc" })
    );
    expect(sink.statusCode).toBe(201);
    expect(sink.data.import).toMatchObject({
      projectId: 1,
      name: "Frame",
      status: "processing",
      format: "ifc",
      elementCount: 0,
      fileName: "frame.ifc",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      transform: { upAxis: "y", scale: 3.280839895013123 },
    });
    expect(sink.data.import).not.toHaveProperty("fileKey");
    expect(sink.body.toString()).not.toContain("/not-exposed");
    expect(mocks.storagePut).toHaveBeenCalledWith(
      expect.stringMatching(/^projects\/1\/model-imports\/[0-9a-f-]+\.ifc$/),
      bytes,
      "application/x-step"
    );
    expect(mocks.access).toHaveBeenCalledWith(
      expect.anything(),
      1,
      "project.edit"
    );
    expect(mocks.log).toHaveBeenCalledOnce();
  });
  it("creates visual-reference GLB imports ready with no indexed elements", async () => {
    const sink = await callUpload(request(glb(), { fileName: "model.GLB" }));
    expect(sink.statusCode).toBe(201);
    expect(sink.data.import).toMatchObject({
      format: "glb",
      status: "ready",
      elementCount: 0,
    });
  });
  it.each(["IFC2X3", "IFC4", "IFC4X3_ADD2"])(
    "accepts supported %s headers",
    async schema => {
      expect((await callUpload(request(ifc(schema)))).statusCode).toBe(201);
    }
  );
  it.each([
    [{ projectId: "NaN" }, 400],
    [{ projectId: "-1" }, 400],
    [{ projectId: "1.5" }, 400],
    [{ name: " " }, 400],
    [{ name: "x".repeat(161) }, 400],
    [{ fileName: "" }, 400],
    [{ fileName: "frame.zip" }, 415],
  ])("rejects metadata %j before reading bytes", async (query, status) => {
    const req = request(ifc(), query);
    const read = vi.spyOn(req, "iterator");
    const result = await callUpload(req);
    expect(result.statusCode).toBe(status);
    expect(read).not.toHaveBeenCalled();
    expect(mocks.storagePut).not.toHaveBeenCalled();
  });
  it.each([
    [undefined, 400],
    ["", 400],
    ["1.2", 400],
    ["-1", 400],
    ["0", 400],
    [String(MAX_IMPORT_BYTES + 1), 413],
  ])("rejects Content-Length %j before reading", async (length, status) => {
    const req = request(ifc(), {}, { "content-length": length });
    const read = vi.spyOn(req, "iterator");
    expect((await callUpload(req)).statusCode).toBe(status);
    expect(read).not.toHaveBeenCalled();
  });
  it("enforces declared length while reading and rejects short bodies", async () => {
    expect(
      (await callUpload(request(ifc(), {}, { "content-length": "20" })))
        .statusCode
    ).toBe(413);
    expect(
      (
        await callUpload(
          request(ifc(), {}, { "content-length": String(ifc().length + 1) })
        )
      ).statusCode
    ).toBe(400);
    expect(mocks.storagePut).not.toHaveBeenCalled();
  });
  it.each([
    [glb(), "frame.ifc"],
    [ifc(), "frame.glb"],
    [Buffer.from("<html>not a model</html>"), "frame.ifc"],
    [ifc("IFC2X2"), "frame.ifc"],
    [ifc("IFC5"), "frame.ifc"],
    [ifc().subarray(0, 70), "frame.ifc"],
  ])(
    "rejects format mismatch, unsupported schema, or damaged body (%s, %s)",
    async (bytes, fileName) => {
      const sink = await callUpload(request(bytes, { fileName }));
      expect(sink.statusCode).toBe(415);
      expect(sink.data.error).toBeTruthy();
      expect(mocks.storagePut).not.toHaveBeenCalled();
    }
  );
  it("rejects damaged GLB lengths, versions, chunks and JSON", async () => {
    for (const alter of [
      (b: Buffer) => b.writeUInt32LE(1, 4),
      (b: Buffer) => b.writeUInt32LE(999, 8),
      (b: Buffer) => b.writeUInt32LE(999, 12),
      (b: Buffer) => b.write("xxx", 20),
    ]) {
      const bytes = glb();
      alter(bytes);
      expect(
        (await callUpload(request(bytes, { fileName: "model.glb" }))).statusCode
      ).toBe(415);
    }
  });
  it("sniffs signatures and hashes correctly across one-byte stream chunks", async () => {
    const bytes = ifc("IFC4X3");
    const result = await readImportUpload(
      Readable.from([...bytes].map(byte => Buffer.from([byte]))),
      bytes.length,
      "ifc"
    );
    expect(result.bytes).toEqual(bytes);
    expect(result.sha256).toBe(
      createHash("sha256").update(bytes).digest("hex")
    );
  });
  it.each(["unsigned", "inactive", "passive", "no-edit"])(
    "rejects %s uploaders without accepting bytes",
    async reason => {
      if (reason === "unsigned")
        mocks.authenticate.mockRejectedValueOnce(ForbiddenError("Session"));
      if (reason === "inactive")
        mocks.authenticate.mockResolvedValueOnce({
          isActive: false,
          accessType: "full",
        });
      if (reason === "passive")
        mocks.authenticate.mockResolvedValueOnce({
          isActive: true,
          accessType: "passive",
        });
      if (reason === "no-edit")
        mocks.access.mockRejectedValueOnce(new Error("project.edit"));
      const req = request();
      const read = vi.spyOn(req, "iterator");
      expect((await callUpload(req)).statusCode).toBe(
        reason === "unsigned" ? 401 : 403
      );
      expect(read).not.toHaveBeenCalled();
      expect(mocks.storagePut).not.toHaveBeenCalled();
    }
  );
  it("bounds concurrent uploads through storage completion, returns a clear 503, and releases slots", async () => {
    let unlock!: () => void;
    const wait = new Promise<void>(resolve => {
      unlock = resolve;
    });
    mocks.storagePut.mockImplementation(async () => {
      await wait;
      return { key: "projects/1/model-imports/random.ifc" };
    });
    const held = [callUpload(), callUpload(), callUpload(), callUpload()];
    await vi.waitFor(() => expect(mocks.storagePut).toHaveBeenCalledTimes(4));
    const busy = await callUpload();
    expect(busy.statusCode).toBe(503);
    expect(busy.data.error).toMatch(
      /uploads are already in progress.*try again/
    );
    unlock();
    for (const h of held) expect((await h).statusCode).toBe(201);
    expect((await callUpload()).statusCode).toBe(201);
  });
  it("releases upload slots on invalid bodies and treats release as idempotent", async () => {
    await callUpload(request(Buffer.from("bad")));
    // One maximum-size upload blocks a second large one (bounded buffered bytes)...
    const a = acquireImportUpload(MAX_IMPORT_BYTES);
    expect(() => acquireImportUpload(MAX_IMPORT_BYTES)).toThrow(
      /large model upload is in progress/
    );
    // ...but a small model still fits beside it, and releases are idempotent.
    const s1 = acquireImportUpload(5 * 1024 * 1024);
    s1();
    s1();
    a();
    a();
    // Several small uploads run together up to the concurrency cap.
    const small = [1, 2, 3, 4].map(() => acquireImportUpload(1024 * 1024));
    expect(() => acquireImportUpload(1024)).toThrow(
      /uploads are already in progress/
    );
    small.forEach(r => r());
    const c = acquireImportUpload(MAX_IMPORT_BYTES);
    c();
    expect(importContentLength(String(MAX_IMPORT_BYTES))).toBe(
      MAX_IMPORT_BYTES
    );
  });
});

describe("authenticated imported-model download", () => {
  it("preserves the same-origin contract and streams only canonical content types with safe headers", async () => {
    expect(importFileUrl(10)).toBe("/api/model-imports/10/file");
    fixture.all(modelImports)[0].fileName = '../bad\r\n"name.ifc';
    const sink = await callDownload();
    expect(sink.statusCode).toBe(200);
    expect(sink.body).toEqual(ifc());
    expect(sink.headers).toMatchObject({
      "content-type": "application/x-step",
      "cache-control": "private, no-cache",
      etag: `"${"a".repeat(64)}"`,
      "x-content-type-options": "nosniff",
    });
    expect(sink.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(sink.headers["content-disposition"]).not.toMatch(/[\r\n]/);
    fixture.all(modelImports)[0].format = "glb";
    expect((await callDownload()).headers["content-type"]).toBe(
      "model/gltf-binary"
    );
  });
  it("returns 304 only after authentication and job authorization, without signing or fetching bytes", async () => {
    const sink = await callDownload(
      request(ifc(), {}, { "if-none-match": `"other", W/"${"a".repeat(64)}"` })
    );
    expect(sink.statusCode).toBe(304);
    expect(mocks.access).toHaveBeenCalledOnce();
    expect(mocks.signedUrl).not.toHaveBeenCalled();
    mocks.authenticate.mockRejectedValueOnce(ForbiddenError("No session"));
    expect(
      (await callDownload(request(ifc(), {}, { "if-none-match": "*" })))
        .statusCode
    ).toBe(401);
  });
  it.each(["unknown", "deleted", "other-job"])(
    "returns identical 404 for %s imports without storage/existence leakage",
    async kind => {
      if (kind === "unknown") fixture.seed(modelImports, []);
      if (kind === "deleted") fixture.all(modelImports)[0].isDeleted = true;
      if (kind === "other-job") {
        fixture.seed(modelImports, [storedImport(10, { projectId: 2 })]);
        mocks.access.mockRejectedValueOnce(new Error("No job access"));
      }
      const sink = await callDownload(
        request(ifc(), {}, { "if-none-match": "*" })
      );
      expect(sink.statusCode).toBe(404);
      expect(sink.data).toEqual({ error: "Not found" });
      expect(sink.headers).not.toHaveProperty("etag");
      expect(mocks.signedUrl).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it.each([
    { isActive: false, accessType: "full" },
    { isActive: true, accessType: "passive" },
  ])("blocks disabled accounts before DB access", async user => {
    mocks.authenticate.mockResolvedValueOnce(user);
    expect((await callDownload()).statusCode).toBe(403);
    expect(mocks.db).not.toHaveBeenCalled();
  });
  it("aborts upstream on browser disconnect rather than buffering the response", async () => {
    let signal!: AbortSignal;
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
      signal = init!.signal!;
      return new globalThis.Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(ifc());
            signal.addEventListener(
              "abort",
              () => controller.error(new Error("Aborted")),
              { once: true }
            );
          },
        })
      );
    });
    const sink = new Sink();
    sink.onFirstWrite = () => sink.destroy();
    await callDownload(request(), sink);
    expect(signal.aborted).toBe(true);
    expect(sink.destroyed).toBe(true);
  });
  it("returns 502 for an upstream failure instead of hanging or sending partial file headers", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new globalThis.Response("missing", { status: 404 })
    );
    const sink = await callDownload();
    expect(sink.statusCode).toBe(502);
    expect(sink.data.error).toMatch(/storage/);
  });
});
