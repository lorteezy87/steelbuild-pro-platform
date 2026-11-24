import express from "express";
import { EventEmitter } from "events";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import {
  finalErrorHandler,
  forwardAsyncRouteErrors,
  installProcessErrorHandlers,
} from "./errors";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach(fn => fn());
});

async function serve(build: (app: express.Express) => void) {
  forwardAsyncRouteErrors();
  const logs: string[] = [];
  const app = express();
  app.use(express.json({ limit: "1kb" }));
  build(app);
  app.use(finalErrorHandler(line => logs.push(line)));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  cleanup.push(() => server.close());
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    logs,
  };
}

describe("route error safety net", () => {
  it("turns a rejected async route into a 500 for that request and keeps serving", async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    cleanup.push(() => process.off("unhandledRejection", onRejection));
    const { url, logs } = await serve(app => {
      app.get("/api/boom", async () => {
        throw new Error("connection lost: secret-detail");
      });
      const router = express.Router();
      router.get("/late", async (_req, res) => {
        await Promise.resolve();
        res.json({ ok: true });
      });
      router.get("/nested", async () => {
        await Promise.resolve();
        throw new Error("nested");
      });
      app.use("/api/v2", router);
    });
    const failed = await fetch(url + "/api/boom");
    expect(failed.status).toBe(500);
    const body = await failed.text();
    expect(JSON.parse(body)).toEqual({ error: "Internal server error" });
    expect(body).not.toContain("secret-detail");
    expect((await fetch(url + "/api/v2/nested")).status).toBe(500);
    // The server is still answering, and nothing reached the process as an unhandled rejection.
    expect(await (await fetch(url + "/api/v2/late")).json()).toEqual({
      ok: true,
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(rejections).toEqual([]);
    expect(logs.map(line => JSON.parse(line))).toEqual([
      expect.objectContaining({
        event: "request_error",
        path: "/api/boom",
        status: 500,
        message: "connection lost: secret-detail",
      }),
      expect.objectContaining({
        event: "request_error",
        path: "/api/v2/nested",
        status: 500,
      }),
    ]);
  });

  it("keeps the body parser's own status and answers API paths in JSON", async () => {
    const { url } = await serve(app => {
      app.post("/api/echo", (req, res) => void res.json(req.body));
    });
    const post = (body: string) =>
      fetch(url + "/api/echo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
    const tooLarge = await post(JSON.stringify({ pad: "x".repeat(5_000) }));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ error: "Request is too large" });
    const malformed = await post("{not json");
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "Bad request" });
  });

  it("cuts the connection when a route fails after it started answering", async () => {
    const { url } = await serve(app => {
      app.get("/api/partial", async (_req, res) => {
        res.write("half");
        await Promise.resolve();
        throw new Error("mid-stream");
      });
    });
    await expect(
      fetch(url + "/api/partial").then(response => response.text())
    ).rejects.toThrow();
  });

  it("answers a synchronous throw outside /api in plain text", async () => {
    const { url } = await serve(app => {
      app.get("/page", () => {
        throw new Error("sync");
      });
    });
    const response = await fetch(url + "/page");
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Internal server error");
  });
});

describe("process error handlers", () => {
  it("logs an unhandled rejection without stopping, and stops once on an uncaught exception", () => {
    const target = new EventEmitter();
    const logs: any[] = [];
    const fatal: string[] = [];
    const control = installProcessErrorHandlers({
      onFatal: reason => fatal.push(reason),
      log: line => logs.push(JSON.parse(line)),
      target: target as any,
    });
    target.emit("unhandledRejection", new Error("sweep failed"));
    expect(fatal).toEqual([]);
    expect(logs[0]).toMatchObject({ event: "unhandled_rejection" });
    expect(logs[0].error).toContain("sweep failed");
    target.emit("uncaughtException", new Error("first"));
    target.emit("uncaughtException", new Error("second"));
    expect(fatal).toEqual(["uncaughtException"]);
    expect(
      logs.filter(entry => entry.event === "uncaught_exception")
    ).toHaveLength(2);
    control.dispose();
    expect(
      target.listenerCount("unhandledRejection") +
        target.listenerCount("uncaughtException")
    ).toBe(0);
  });
});
