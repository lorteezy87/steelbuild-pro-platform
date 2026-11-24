import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { registerReadiness } from "./readiness";

const servers: { close: () => void }[] = [];
afterEach(() => {
  servers.splice(0).forEach(s => s.close());
});

async function ready(deps: Partial<Parameters<typeof registerReadiness>[1]>) {
  const app = express();
  registerReadiness(app, {
    pingDatabase: async () => 1,
    backupHealth: () => "ok",
    isClosing: () => false,
    timeoutMs: 80,
    ...deps,
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  servers.push(server);
  const response = await fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ready`
  );
  return { status: response.status, body: await response.json() };
}

describe("/api/ready", () => {
  it("is 200 when the database answers, and reports backup health", async () => {
    expect(await ready({})).toEqual({
      status: 200,
      body: { status: "ok", database: "ok", backup: "ok" },
    });
    expect((await ready({ backupHealth: () => "failed" })).body.backup).toBe(
      "failed"
    );
  });
  it("is 503 when the database errors or hangs", async () => {
    expect(
      await ready({
        pingDatabase: async () => {
          throw new Error("ECONNREFUSED 10.0.0.5");
        },
      })
    ).toEqual({
      status: 503,
      body: { status: "unavailable", database: "down", backup: "ok" },
    });
    expect(
      (await ready({ pingDatabase: () => new Promise(() => {}) })).status
    ).toBe(503);
  });
  it("is 503 while shutting down", async () => {
    expect(await ready({ isClosing: () => true })).toMatchObject({
      status: 503,
      body: { status: "stopping" },
    });
  });
});
