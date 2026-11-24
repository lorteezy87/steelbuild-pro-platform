import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
const h = vi.hoisted(() => ({
  authenticate: vi.fn(),
  authorize: vi.fn(),
  query: vi.fn(async () => [[]]),
}));
vi.mock("mysql2/promise", () => ({
  default: { createPool: () => ({ query: h.query }) },
}));
vi.mock("./_core/sdk", () => ({
  sdk: { authenticateRequest: h.authenticate },
}));
vi.mock("./security/guard", () => ({ requireJobModule: h.authorize }));
import { filePath, prepareLocal, storageSignature } from "./local";
import { storageGetSignedUrl } from "./storage";

let root: string, server: Server, base: string;
const activeKey = "projects/7/model-imports/known-active.ifc";
const deletedKey = "projects/7/model-imports/known-soft-deleted.glb";
const drawingKey = "drawings/7/known.pdf";
beforeEach(async () => {
  vi.clearAllMocks();
  h.authorize.mockResolvedValue(undefined);
  root = await mkdtemp(path.join(tmpdir(), "sbp-local-storage-"));
  vi.stubEnv("LOCAL_MODE", "true");
  vi.stubEnv("LOCAL_DATA_DIR", root);
  // The account is active but belongs to another job. The generic route must not serve imports.
  h.authenticate.mockResolvedValue({
    id: 99,
    isActive: true,
    accessType: "full",
  });
  const app = express();
  await prepareLocal(app); // mysql is mocked; no real DB or bootstrap.
  for (const key of [activeKey, deletedKey, drawingKey]) {
    await mkdir(path.dirname(filePath(key)), { recursive: true });
    await writeFile(filePath(key), "fixture file bytes");
  }
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test listener");
  vi.stubEnv("PORT", String(address.port));
  base = `http://127.0.0.1:${address.port}/manus-storage/`;
});
afterEach(async () => {
  if (server)
    await new Promise<void>((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  if (root) await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("LOCAL_MODE generic storage import isolation (mock DB only)", () => {
  it.each([activeKey, deletedKey])(
    "known import key is not served unsigned, regardless of account/job or deletion: %s",
    async key => {
      const response = await fetch(base + key);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not Found");
      expect(h.authenticate).not.toHaveBeenCalled();
    }
  );
  it("retains the canonical import route's signed internal download without a browser session", async () => {
    h.authenticate.mockRejectedValue(new Error("No session"));
    const response = await fetch(await storageGetSignedUrl(activeKey));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("fixture file bytes");
    expect(h.authenticate).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it.each(["invalid", "expired", "wrong-key", "too-long"])(
    "rejects %s import signatures with the same not-found body",
    async kind => {
      const expires = String(
        Date.now() +
          (kind === "expired" ? -1000 : kind === "too-long" ? 600000 : 300000)
      );
      const sig =
        kind === "invalid"
          ? "invalid"
          : storageSignature(
              kind === "wrong-key" ? drawingKey : activeKey,
              expires
            );
      const response = await fetch(
        `${base}${activeKey}?expires=${expires}&sig=${sig}`
      );
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("Not Found");
    }
  );
  it("serves unsigned drawing files only after project authorization", async () => {
    const response = await fetch(base + drawingKey);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("fixture file bytes");
    expect(h.authenticate).toHaveBeenCalledOnce();
    expect(h.authorize).toHaveBeenCalledWith(
      expect.objectContaining({ user: expect.objectContaining({ id: 99 }) }),
      7
    );
  });
  it("denies a different project user and unknown namespaces", async () => {
    h.authorize.mockRejectedValueOnce(new Error("Forbidden"));
    expect((await fetch(base + drawingKey)).status).toBe(403);
    expect((await fetch(base + "unknown/7/known.pdf")).status).toBe(404);
  });
  it("keeps other namespaces' unauthenticated and disabled-account behavior", async () => {
    h.authenticate.mockRejectedValueOnce(new Error("No session"));
    expect((await fetch(base + drawingKey)).status).toBe(401);
    h.authenticate.mockResolvedValueOnce({
      isActive: false,
      accessType: "full",
    });
    expect((await fetch(base + drawingKey)).status).toBe(403);
    h.authenticate.mockResolvedValueOnce({
      isActive: true,
      accessType: "passive",
    });
    expect((await fetch(base + drawingKey)).status).toBe(403);
  });
  it("keeps the ordinary not-found response unchanged", async () => {
    const response = await fetch(base + "drawings/7/missing.pdf");
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not Found");
  });
  it("does not register storage aliases in hosted mode", async () => {
    vi.stubEnv("LOCAL_MODE", "false");
    const app = { get: vi.fn() };
    await prepareLocal(app as never);
    expect(app.get).not.toHaveBeenCalled();
  });
});
