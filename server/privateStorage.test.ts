import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
const h = vi.hoisted(() => ({
  tenant: vi.fn(),
  auth: vi.fn(),
  access: vi.fn(),
  db: vi.fn(),
}));
vi.mock("./tenancy", () => ({
  sharedHosting: () => true,
  requireTenant: h.tenant,
}));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: h.auth } }));
vi.mock("./db", () => ({ db: h.db }));
vi.mock("./security/guard", () => ({
  requireJobModule: h.access,
  requirePriv: h.access,
}));
import {
  privateStoragePath,
  privateStoragePut,
  privateStorageResponse,
  privateCompanyLogoUrl,
} from "./privateStorage";
import { servePrivateStorage } from "./privateStorageRoute";
import { storageGetSignedUrl } from "./storage";
import { registerDrawingFiles } from "./drawingFiles";
import { registerModelImportFiles } from "./modelImportFiles";
import {
  drawingRevisions,
  drawingSheets,
  modelImports,
} from "../drizzle/schema";
const als = new AsyncLocalStorage<{ id: string; storageRoot: string }>();
let root: string;
const key = "drawings/7/identical.pdf";
class Sink extends Writable {
  statusCode = 200;
  headersSent = false;
  chunks: Buffer[] = [];
  _write(chunk: Buffer, _encoding: BufferEncoding, cb: () => void) {
    this.headersSent = true;
    this.chunks.push(Buffer.from(chunk));
    cb();
  }
  set() {
    return this;
  }
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  send(text: string) {
    this.end(text);
    return this;
  }
  json(value: unknown) {
    this.end(JSON.stringify(value));
    return this;
  }
  removeHeader() {}
  sendStatus(code: number) {
    this.statusCode = code;
    this.end();
    return this;
  }
}
const tenant = (id: string) => ({ id, storageRoot: path.join(root, id) });
beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(path.resolve("work-private-storage-"));
  h.tenant.mockImplementation(() => {
    const t = als.getStore();
    if (!t) throw new Error("Tenant required");
    return t;
  });
  h.auth.mockResolvedValue({
    id: 1,
    role: "user",
    isActive: true,
    accessType: "full",
  });
  h.access.mockResolvedValue(undefined);
  h.db.mockImplementation(async () => ({
    select: () => {
      const q = {
        from: () => q,
        innerJoin: () => q,
        where: () => q,
        limit: async () => [{ projectId: 7 }],
      };
      return q;
    },
  }));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
describe("private company file boundary", () => {
  it("concurrent identical file keys and numeric IDs resolve only in the active company", async () => {
    await Promise.all(
      ["a", "b"].map(id =>
        als.run(tenant(id), () => privateStoragePut(key, `secret-${id}`))
      )
    );
    const results = await Promise.all(
      ["a", "b"].map(id =>
        als.run(tenant(id), async () => {
          const sink = new Sink();
          await servePrivateStorage({ params: { 0: key } } as any, sink as any);
          return Buffer.concat(sink.chunks).toString();
        })
      )
    );
    expect(results).toEqual(["secret-a", "secret-b"]);
  });
  it("drawing and model ID routes stream each company disk without fetching signed URLs", async () => {
    const routes = new Map<string, Function>();
    const app = {
      get: (url: string, handler: Function) => routes.set(url, handler),
      post: () => {},
    };
    registerDrawingFiles(app as any);
    registerModelImportFiles(app as any);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Network forbidden"));
    h.db.mockImplementation(async () => ({
      select: () => {
        let table: unknown;
        const q = {
          from: (value: unknown) => {
            table = value;
            return q;
          },
          where: () => q,
          limit: async () =>
            table === drawingRevisions
              ? [
                  {
                    id: 1,
                    sheetId: 1,
                    number: 1,
                    fileKey: key,
                    fileName: "same.pdf",
                  },
                ]
              : table === drawingSheets
                ? [{ projectId: 7, sheetNumber: "S1" }]
                : table === modelImports
                  ? [
                      {
                        id: 1,
                        projectId: 7,
                        fileKey: "projects/7/model-imports/same.glb",
                        fileName: "same.glb",
                        format: "glb",
                        sha256: "same",
                      },
                    ]
                  : [],
        };
        return q;
      },
    }));
    try {
      const output = await Promise.all(
        ["a", "b"].map(id =>
          als.run(tenant(id), async () => {
            await privateStoragePut(key, `drawing-${id}`);
            await privateStoragePut(
              "projects/7/model-imports/same.glb",
              `model-${id}`
            );
            const drawing = new Sink(),
              model = new Sink();
            await routes.get("/api/drawings/rev/:id/:kind")!(
              { params: { id: "1", kind: "pdf" }, get: () => undefined },
              drawing
            );
            await routes.get("/api/model-imports/:id/file")!(
              { params: { id: "1" }, get: () => undefined },
              model
            );
            expect(drawing.statusCode).toBe(200);
            expect(model.statusCode).toBe(200);
            return [
              Buffer.concat(drawing.chunks).toString(),
              Buffer.concat(model.chunks).toString(),
            ];
          })
        )
      );
      expect(output).toEqual([
        ["drawing-a", "model-a"],
        ["drawing-b", "model-b"],
      ]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
  it("rechecks revoked job access even with a signature or known key", async () => {
    await als.run(tenant("a"), async () => {
      await privateStoragePut(key, "secret");
      h.access.mockRejectedValue(new Error("revoked"));
      const sink = new Sink();
      await servePrivateStorage(
        { params: { 0: key }, query: { sig: "old-token" } } as any,
        sink as any
      );
      expect(sink.statusCode).toBe(404);
      expect(sink.chunks).toHaveLength(0);
    });
  });
  it("denies inactive membership and missing file rows", async () => {
    await als.run(tenant("a"), async () => {
      h.auth.mockResolvedValueOnce({ id: 1, isActive: false });
      const sink = new Sink();
      await servePrivateStorage({ params: { 0: key } } as any, sink as any);
      expect(sink.statusCode).toBe(403);
      expect(h.db).not.toHaveBeenCalled();
      const q = {
        from: () => q,
        innerJoin: () => q,
        where: () => q,
        limit: async () => [],
      };
      h.db.mockResolvedValue({ select: () => q });
      const missing = new Sink();
      await servePrivateStorage({ params: { 0: key } } as any, missing as any);
      expect(missing.statusCode).toBe(404);
    });
  });
  it("only exposes canonical private raster branding from legacy company settings", () => {
    als.run(tenant("a"), () => {
      expect(privateCompanyLogoUrl("/manus-storage/company/logo_abc.png")).toBe(
        "/manus-storage/company/logo_abc.png"
      );
      for (const url of [
        "https://other-company/logo.png",
        "//other-company/logo.png",
        "/manus-storage/company/logo_../other.png",
        "/manus-storage/company/logo_a.svg",
        "/manus-storage/company/logo_a.png?sig=old",
        "/manus-storage/company/%2e%2e/a.png",
      ])
        expect(privateCompanyLogoUrl(url)).toBe("");
    });
  });
  it("fails closed without context, for remote URLs, traversal and signed URL bypasses", async () => {
    expect(() => privateStoragePath(key)).toThrow();
    await als.run(tenant("a"), async () => {
      for (const bad of [
        "../b/file",
        "/absolute",
        "https://evil/file",
        "x:stream",
        "a\\b",
        "%2e%2e/b",
        "a/../b",
      ])
        expect(() => privateStoragePath(bad)).toThrow();
      await expect(storageGetSignedUrl(key)).rejects.toThrow("authenticated");
      await expect(privateStorageResponse(key)).rejects.toThrow();
    });
  });
});
