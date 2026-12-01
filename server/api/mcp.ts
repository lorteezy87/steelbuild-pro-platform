/**
 * MCP endpoint: lets an AI assistant (Highlight, Claude, …) read SteelBuild Pro through the Model Context Protocol.
 *
 * Read-only. It offers the in-app assistant's lookups, each of which runs the app's own permission-checked
 * procedure as the token's owner, so a caller sees exactly what that person could open in the app. The memory
 * actions and the money lookups are left out, and money fields are removed from every other result
 * (see mcpRedact.ts).
 *
 * Transport: MCP "streamable HTTP" answered as plain JSON, with no session. Every POST is authenticated with a
 * personal API token (the same `Authorization: Bearer ks_…` tokens as /api/v2) and stands alone, so any app
 * process can answer any call.
 */
import express, { type Request, type Response, type Router } from "express";
import type { TrpcContext } from "../_core/context";
import { ensureBootstrap } from "../bootstrap";
import {
  LOOKUP_TOOLS,
  TOOL_LABELS,
  runTool,
} from "../services/assistant/tools";
import { redactMoney } from "./mcpRedact";
import { ApiError, authenticate, type Authed } from "./v2";

export const MCP_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];

/** Lookups not offered over MCP: money (kept inside the app for now) and the calculator (the caller has its own). */
export const MCP_EXCLUDED = new Set([
  "job_financials",
  "schedule_of_values",
  "pay_application",
  "job_expenses",
  "calculate",
]);

export const MCP_TOOLS = LOOKUP_TOOLS.filter(t => !MCP_EXCLUDED.has(t.name));
const OFFERED = new Set(MCP_TOOLS.map(t => t.name));

const INSTRUCTIONS =
  "Read-only access to one company's SteelBuild Pro workspace (structural steel erection project management): " +
  "jobs, schedules, look-ahead, RFIs and other logs, daily reports, deliveries, drawings, documents and crew workload. " +
  "Start with list_jobs to get a job's id, then pass it as projectId. Nothing here changes data.";

type Deps = {
  authenticate: (req: Request, res: Response) => Promise<Authed>;
  runTool: typeof runTool;
  ensureBootstrap: () => Promise<unknown>;
};

type RpcId = string | number | null;
type RpcMessage = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

const rpcError = (id: RpcId, code: number, message: string) => ({
  jsonrpc: "2.0" as const,
  id,
  error: { code, message },
});
const rpcResult = (id: RpcId, result: unknown) => ({
  jsonrpc: "2.0" as const,
  id,
  result,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Answer one JSON-RPC message. Returns null for a notification or a response, which get no reply. */
export async function handleMcpMessage(
  msg: unknown,
  ctx: TrpcContext & { user: NonNullable<TrpcContext["user"]> },
  run: typeof runTool = runTool
): Promise<ReturnType<typeof rpcError> | ReturnType<typeof rpcResult> | null> {
  if (!isObject(msg) || (msg as RpcMessage).jsonrpc !== "2.0")
    return rpcError(null, -32600, "Not a JSON-RPC 2.0 message");
  const { id, method, params } = msg as RpcMessage;
  if (typeof method !== "string") return null; // a response from the client; nothing to do
  const isRequest = typeof id === "string" || typeof id === "number";
  if (!isRequest) return null; // notifications (initialized, cancelled, …) need no answer
  const rid = id as string | number;
  switch (method) {
    case "initialize": {
      const asked = isObject(params) ? params.protocolVersion : undefined;
      return rpcResult(rid, {
        protocolVersion:
          typeof asked === "string" && MCP_PROTOCOL_VERSIONS.includes(asked)
            ? asked
            : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: {
          name: "steelbuild-pro",
          title: "SteelBuild Pro",
          version: "1.0.0",
        },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(rid, {});
    case "tools/list":
      return rpcResult(rid, {
        tools: MCP_TOOLS.map(t => ({
          name: t.name,
          title: TOOL_LABELS[t.name] ?? t.name,
          description: t.description,
          inputSchema: t.input_schema,
          annotations: {
            title: TOOL_LABELS[t.name] ?? t.name,
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        })),
      });
    case "tools/call": {
      const name = isObject(params) ? params.name : undefined;
      const args = isObject(params) ? (params.arguments ?? {}) : {};
      if (typeof name !== "string" || !OFFERED.has(name))
        return rpcError(rid, -32602, `Unknown tool: ${String(name)}`);
      if (!isObject(args))
        return rpcError(rid, -32602, "arguments must be an object");
      const out = await run(ctx, name, args, null, redactMoney);
      return rpcResult(rid, {
        content: [{ type: "text", text: out.text }],
        isError: out.isError,
      });
    }
    default:
      return rpcError(rid, -32601, `Method not found: ${method}`);
  }
}

export function createMcpRouter(overrides: Partial<Deps> = {}): Router {
  const deps: Deps = { authenticate, runTool, ensureBootstrap, ...overrides };
  const r = express.Router();

  r.post("/", async (req, res) => {
    try {
      await deps.ensureBootstrap();
      const { user } = await deps.authenticate(req, res);
      const ctx = { req, res, user } as TrpcContext & { user: typeof user };
      const body: unknown = req.body;
      if (Array.isArray(body)) {
        if (!body.length || body.length > 20)
          return void res
            .status(400)
            .json(rpcError(null, -32600, "Send 1 to 20 messages in a batch"));
        const replies = [];
        for (const m of body) {
          const reply = await handleMcpMessage(m, ctx, deps.runTool);
          if (reply) replies.push(reply);
        }
        return void (replies.length
          ? res.status(200).json(replies)
          : res.status(202).end());
      }
      const reply = await handleMcpMessage(body, ctx, deps.runTool);
      return void (reply ? res.status(200).json(reply) : res.status(202).end());
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401)
          res.setHeader("WWW-Authenticate", 'Bearer realm="SteelBuild Pro"');
        return void res
          .status(e.status)
          .json(rpcError(null, -32001, e.message));
      }
      console.error("[mcp] unexpected", e);
      return void res
        .status(500)
        .json(rpcError(null, -32603, "Unexpected server error"));
    }
  });

  // No server-to-client stream and no sessions: the spec's answer for both is 405.
  r.all("/", (_req, res) => {
    res.setHeader("Allow", "POST");
    res
      .status(405)
      .json(
        rpcError(null, -32000, "Use POST. This endpoint has no event stream.")
      );
  });

  return r;
}
