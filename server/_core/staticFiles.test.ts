import express from "express";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "fs";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerStaticFiles } from "./staticFiles";

let url = "";
let close = () => {};
const dist = mkdtempSync(path.join(tmpdir(), "sb-static-"));

beforeAll(async () => {
  mkdirSync(path.join(dist, "assets"));
  writeFileSync(
    path.join(dist, "index.html"),
    "<!doctype html><title>app</title>"
  );
  writeFileSync(path.join(dist, "field-sw.js"), "self.x=1");
  writeFileSync(
    path.join(dist, "assets", "Jobs-abc123.js"),
    "export default 1"
  );
  const app = express();
  app.use(
    "/api",
    (_req, res) => void res.status(404).json({ error: "Not found" })
  );
  registerStaticFiles(app, dist);
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => {
  close();
  rmSync(dist, { recursive: true, force: true });
});

describe("static files", () => {
  it("caches hashed assets for a year without revalidation", async () => {
    const response = await fetch(url + "/assets/Jobs-abc123.js");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable"
    );
  });

  it("answers a missing asset with 404, not the app page (a tab open across a deploy)", async () => {
    const response = await fetch(url + "/assets/Jobs-oldhash.js");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("revalidates the page, the service worker and deep links on every load", async () => {
    for (const route of [
      "/",
      "/index.html",
      "/field-sw.js",
      "/jobs/12/schedule",
    ]) {
      const response = await fetch(url + route);
      expect(response.status, route).toBe(200);
      expect(response.headers.get("cache-control"), route).toBe("no-cache");
    }
    const notFound = await fetch(url + "/404");
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("cache-control")).toBe("no-cache");
    expect(await (await fetch(url + "/jobs/12/schedule")).text()).toContain(
      "<title>app</title>"
    );
  });
});
