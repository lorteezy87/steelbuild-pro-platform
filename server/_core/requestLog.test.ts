import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requestLog } from "./requestLog";

describe("the request log", () => {
  const lines: Record<string, unknown>[] = [];
  let clock = 0;
  let server: http.Server;
  let port: number;
  const get = (path: string) =>
    new Promise<{ status: number; id: string | undefined }>(resolve =>
      http.get({ port, path }, res => {
        res.resume();
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            id: res.headers["x-request-id"] as string | undefined,
          })
        );
      })
    );

  beforeAll(() => {
    const app = express();
    app.use(
      requestLog({
        log: line => lines.push(JSON.parse(line)),
        now: () => (clock += 40),
        enabled: true,
      })
    );
    app.get("/api/health", (_req, res) => void res.json({ status: "ok" }));
    app.get("/api/jobs", (_req, res) => void res.json([]));
    app.get("/api/broken", (_req, res) => void res.status(500).json({}));
    app.get("/page", (_req, res) => void res.send("page"));
    server = app.listen(0);
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise(resolve => server.close(resolve)));

  it("writes one line per API request, with the ID the caller received", async () => {
    const ok = await get("/api/jobs?secret=do-not-log");
    const broken = await get("/api/broken");
    await get("/page");
    const health = await get("/api/health");
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      event: "request",
      method: "GET",
      path: "/api/jobs",
      status: 200,
      ms: 40,
      requestId: ok.id,
    });
    expect(lines[1]).toMatchObject({ path: "/api/broken", status: 500 });
    expect(lines[1].requestId).toBe(broken.id);
    expect(JSON.stringify(lines)).not.toContain("do-not-log");
    // Health checks are answered and carry an ID, but are not logged.
    expect(health.status).toBe(200);
    expect(health.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
