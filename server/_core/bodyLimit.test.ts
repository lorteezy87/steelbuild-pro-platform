import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "@shared/const";
import { sessionAwareBodyParsers } from "./bodyLimit";

const servers: { close: () => void }[] = [];
afterEach(() => {
  servers.splice(0).forEach(s => s.close());
});

async function start() {
  const verified: string[] = [];
  const app = express();
  app.use(
    sessionAwareBodyParsers(async token => {
      verified.push(token);
      return token === "good" ? { openId: "u" } : null;
    })
  );
  app.post("*", (req, res) =>
    res.json({ bytes: JSON.stringify(req.body).length })
  );
  app.get("*", (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (
    path: string,
    size: number,
    headers: Record<string, string> = {}
  ) =>
    fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ data: "x".repeat(size) }),
    });
  return { url, post, verified };
}
const MB = 1024 * 1024;

describe("session-aware request body limits", () => {
  it("accepts small anonymous bodies (sign-in) and refuses large ones with 413", async () => {
    const { post } = await start();
    expect((await post("/api/local/login", 2_000)).status).toBe(200);
    expect((await post("/api/trpc/anything", 2 * MB)).status).toBe(413);
  });

  it("accepts large bodies from a valid session cookie", async () => {
    const { post } = await start();
    const response = await post("/api/trpc/documents.upload", 5 * MB, {
      Cookie: `${COOKIE_NAME}=good`,
    });
    expect(response.status).toBe(200);
    expect((await response.json()).bytes).toBeGreaterThan(5 * MB);
  });

  it("treats an invalid or forged session as anonymous", async () => {
    const { post } = await start();
    expect(
      (
        await post("/api/trpc/documents.upload", 2 * MB, {
          Cookie: `${COOKIE_NAME}=forged`,
        })
      ).status
    ).toBe(413);
    expect(
      (
        await post("/api/trpc/documents.upload", 2 * MB, {
          Authorization: "Bearer forged",
        })
      ).status
    ).toBe(413);
  });

  it("does not run REST API tokens through session verification, and skips verification for bodiless requests", async () => {
    const { url, post, verified } = await start();
    expect(
      (
        await post("/api/v2/tasks", 2_000, {
          Authorization: "Bearer sbp_token",
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(url + "/api/trpc/auth.me", {
          headers: { Cookie: `${COOKIE_NAME}=good` },
        })
      ).status
    ).toBe(200);
    expect(verified).toEqual([]);
  });
});
