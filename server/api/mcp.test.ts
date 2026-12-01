import { createServer, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The real token check and lookups need a company database; the wire protocol does not.
vi.mock("../bootstrap", () => ({ ensureBootstrap: async () => undefined }));
vi.mock("./v2", () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string
    ) {
      super(message);
    }
  }
  return { ApiError, authenticate: async () => ({}) };
});

import { ApiError } from "./v2";
import { MCP_EXCLUDED, MCP_TOOLS, createMcpRouter } from "./mcp";
import { redactMoney } from "./mcpRedact";
import { LOOKUP_TOOLS, TOOLS } from "../services/assistant/tools";

const user = { id: 7, name: "Test PM", role: "admin", accessType: "full" };
const runTool = vi.fn(
  async (
    _ctx: unknown,
    name: string,
    input: unknown,
    _open?: unknown,
    _transform?: unknown
  ) => ({
    text: JSON.stringify({ name, input }),
    isError: false,
  })
);
const authenticate = vi.fn(async (req: express.Request) => {
  if (req.header("authorization") !== "Bearer good")
    throw new ApiError(401, "unauthorized", "Invalid API token");
  return { user, tokenId: 1 } as never;
});

let server: Server;
let url: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/mcp",
    createMcpRouter({
      authenticate,
      runTool: runTool as never,
      ensureBootstrap: async () => undefined,
    })
  );
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/mcp`;
});
afterAll(
  () => new Promise<void>(resolve => void server.close(() => resolve()))
);

const post = (body: unknown, token = "good") =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
const rpc = (method: string, params?: unknown, id: number | string = 1) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

describe("MCP endpoint", () => {
  it("refuses a call without a valid token, before running anything", async () => {
    const res = await post(rpc("tools/list"), "wrong");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect((await res.json()).error.message).toBe("Invalid API token");
    expect(runTool).not.toHaveBeenCalled();
  });

  it("answers initialize with the asked protocol version, or its newest for an unknown one", async () => {
    const known = await (
      await post(rpc("initialize", { protocolVersion: "2025-03-26" }))
    ).json();
    expect(known.result.protocolVersion).toBe("2025-03-26");
    expect(known.result.serverInfo.name).toBe("steelbuild-pro");
    expect(known.result.capabilities.tools).toBeDefined();
    const unknown = await (
      await post(rpc("initialize", { protocolVersion: "1999-01-01" }))
    ).json();
    expect(unknown.result.protocolVersion).toBe("2025-11-25");
  });

  it("accepts notifications with 202 and no body", async () => {
    const res = await post({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("lists only read-only lookups: no memory actions and no money", async () => {
    const { result } = await (await post(rpc("tools/list"))).json();
    const names: string[] = result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("list_jobs");
    expect(names).toContain("lookahead");
    expect(names).toContain("log_items");
    for (const hidden of [
      "remember",
      "forget",
      "resolve_watch",
      "job_financials",
      "schedule_of_values",
      "pay_application",
      "job_expenses",
    ])
      expect(names).not.toContain(hidden);
    for (const t of result.tools) {
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.inputSchema.type).toBe("object");
    }
    expect(names.length).toBe(MCP_TOOLS.length);
  });

  it("every excluded name is a real lookup, and the memory actions are not lookups", () => {
    const lookups = new Set(LOOKUP_TOOLS.map(t => t.name));
    for (const name of MCP_EXCLUDED) expect(lookups.has(name)).toBe(true);
    for (const name of ["remember", "forget", "resolve_watch"]) {
      expect(lookups.has(name)).toBe(false);
      expect(TOOLS.some(t => t.name === name)).toBe(true);
    }
  });

  it("runs an offered tool as the token's owner and returns its text", async () => {
    runTool.mockClear();
    const { result } = await (
      await post(
        rpc("tools/call", { name: "job_schedule", arguments: { projectId: 3 } })
      )
    ).json();
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0].text)).toEqual({
      name: "job_schedule",
      input: { projectId: 3 },
    });
    const [ctx, , , openProject, transform] = runTool.mock
      .calls[0] as unknown as [
      { user: typeof user },
      string,
      unknown,
      number | null,
      (v: unknown) => unknown,
    ];
    expect(ctx.user).toBe(user);
    expect(openProject).toBeNull();
    expect(transform).toBe(redactMoney);
  });

  it("will not run a hidden or unknown tool, even when asked by name", async () => {
    runTool.mockClear();
    for (const name of ["remember", "job_financials", "drop_everything"]) {
      const body = await (
        await post(rpc("tools/call", { name, arguments: {} }))
      ).json();
      expect(body.error.code).toBe(-32602);
    }
    expect(runTool).not.toHaveBeenCalled();
  });

  it("answers a batch in order and reports unknown methods", async () => {
    const body = await (
      await post([
        rpc("ping", undefined, "a"),
        { jsonrpc: "2.0", method: "notifications/initialized" },
        rpc("resources/list", undefined, "b"),
      ])
    ).json();
    expect(body).toHaveLength(2);
    expect(body[0]).toEqual({ jsonrpc: "2.0", id: "a", result: {} });
    expect(body[1].error.code).toBe(-32601);
  });

  it("has no event stream: GET and DELETE are 405", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await fetch(url, { method });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });
});
