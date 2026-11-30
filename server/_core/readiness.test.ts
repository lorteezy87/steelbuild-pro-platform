import express from "express";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import {
  healthcheckHost,
  platformHealthcheck,
  registerReadiness,
} from "./readiness";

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

describe("the host's own health checker", () => {
  const deps = {
    pingDatabase: async () => 1,
    backupHealth: () => "ok",
    isClosing: () => false,
  };
  async function ask(host: string, path = "/api/ready", only?: string | null) {
    const app = express();
    app.use(platformHealthcheck(deps, only === undefined ? undefined : only));
    // Stands in for company routing, which turns away hosts that are not a company.
    app.use(
      (_req, res) =>
        void res.status(421).json({ error: "Unknown company host" })
    );
    const server = createServer(app);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as AddressInfo;
      return await new Promise<number>((resolve, reject) => {
        httpRequest(
          { host: "127.0.0.1", port, path, headers: { Host: host } },
          res => {
            res.resume();
            resolve(res.statusCode ?? 0);
          }
        )
          .on("error", reject)
          .end();
      });
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
  it("answers /api/ready for the checker's hostname only", async () => {
    expect(await ask("healthcheck.railway.app")).toBe(200);
    expect(await ask("healthcheck.railway.app:8080")).toBe(200);
    expect(await ask("HealthCheck.Railway.App")).toBe(200);
    expect(await ask("attacker.example.test")).toBe(421);
    expect(await ask("healthcheck.railway.app.example.test")).toBe(421);
    // Nothing else is opened up on that hostname.
    expect(await ask("healthcheck.railway.app", "/api/trpc/auth.me")).toBe(421);
    expect(await ask("healthcheck.railway.app", "/")).toBe(421);
  });
  it("uses HEALTHCHECK_HOST when set, and can be turned off", async () => {
    expect(healthcheckHost({})).toBe("healthcheck.railway.app");
    expect(healthcheckHost({ HEALTHCHECK_HOST: "Probe.Internal" })).toBe(
      "probe.internal"
    );
    expect(healthcheckHost({ HEALTHCHECK_HOST: "off" })).toBeNull();
    expect(healthcheckHost({ HEALTHCHECK_HOST: "bad host!" })).toBe(
      "healthcheck.railway.app"
    );
    expect(await ask("probe.internal", "/api/ready", "probe.internal")).toBe(
      200
    );
    expect(await ask("healthcheck.railway.app", "/api/ready", null)).toBe(421);
  });
});
