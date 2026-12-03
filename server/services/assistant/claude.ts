import type { AssistantConfig, Usage } from "./config";

export type Citation = {
  type: string;
  url?: string;
  title?: string | null;
  cited_text?: string;
};
export type TextBlock = {
  type: "text";
  text: string;
  citations?: Citation[] | null;
};
export type ToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
};
export type ToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
};
/** Blocks the provider produces itself (web search calls and their results). Passed back exactly as received. */
export type ServerBlock = {
  type: "server_tool_use" | "web_search_tool_result" | (string & {});
  [key: string]: unknown;
};
export type ResponseBlock = TextBlock | ToolUseBlock | ServerBlock;
/** A PDF or page image sent for the model to look at (drawing review). */
export type FileBlock =
  | {
      type: "document";
      source: { type: "base64"; media_type: "application/pdf"; data: string };
      title?: string;
      cache_control?: { type: "ephemeral" };
    }
  | {
      type: "image";
      source: {
        type: "base64";
        media_type: "image/jpeg" | "image/png" | "image/webp";
        data: string;
      };
      cache_control?: { type: "ephemeral" };
    };
export type ClaudeMessage = {
  role: "user" | "assistant";
  content:
    | string
    | Array<
        TextBlock | ToolUseBlock | ToolResultBlock | ServerBlock | FileBlock
      >;
};
export type ClaudeTool = {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
};
/** A tool the provider runs (web search); it has a versioned type instead of an input schema. */
export type ServerTool = { type: string; name: string; [key: string]: unknown };
export type SystemBlock = {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
};
export type ClaudeResponse = {
  content: ResponseBlock[];
  stop_reason: string | null;
  usage: Usage;
  model: string;
};

export class AssistantError extends Error {
  constructor(
    public code: "not_configured" | "budget" | "provider" | "forbidden",
    message: string
  ) {
    super(message);
  }
}

export const isText = (b: ResponseBlock): b is TextBlock =>
  b.type === "text" && typeof (b as TextBlock).text === "string";
export const isToolUse = (b: ResponseBlock): b is ToolUseBlock =>
  b.type === "tool_use";

/**
 * One call to the Claude Messages API. No retries on 4xx; one retry on overload / 5xx.
 *
 * `system` may be blocks so the fixed instructions can be marked cacheable apart from the per-turn job data.
 * The top-level cache_control asks the provider to cache the conversation so far, which makes the later rounds
 * of a tool loop (same tools, same system, growing messages) cost a fraction of the first.
 */
export async function callClaude(
  c: AssistantConfig,
  body: {
    system: string | SystemBlock[];
    messages: ClaudeMessage[];
    tools?: Array<ClaudeTool | ServerTool>;
    /** Force one tool (structured answers). */
    tool_choice?: { type: "tool"; name: string } | { type: "auto" };
    /** Overrides for long single calls (drawing review). */
    maxTokens?: number;
    timeoutMs?: number;
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClaudeResponse> {
  if (!c.apiKey)
    throw new AssistantError(
      "not_configured",
      "The assistant has no API key yet (ANTHROPIC_API_KEY)."
    );
  const send = () =>
    fetchImpl(`${c.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": c.apiKey!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: c.model,
        max_tokens: body.maxTokens ?? c.maxOutputTokens,
        cache_control: { type: "ephemeral" },
        system: body.system,
        messages: body.messages,
        tools: body.tools,
        ...(body.tool_choice ? { tool_choice: body.tool_choice } : {}),
      }),
      signal: AbortSignal.timeout(body.timeoutMs ?? 120_000),
    });
  let res = await send();
  if (res.status === 529 || res.status >= 500) {
    await new Promise(r => setTimeout(r, 1500));
    res = await send();
  }
  if (!res.ok) {
    // Never echo the key or the request; the provider's message is enough to act on.
    const detail = await res
      .json()
      .then(j => String(j?.error?.message ?? ""))
      .catch(() => "");
    const hint =
      res.status === 401
        ? "The API key was rejected. Check ANTHROPIC_API_KEY in Railway."
        : res.status === 404
          ? `The model "${c.model}" was not found. Check ASSISTANT_MODEL.`
          : res.status === 429
            ? "The provider rate or spend limit was reached."
            : res.status === 400 && /web search/i.test(detail)
              ? "Web search is turned off for this API account. Turn it on in the Claude Console, or set ASSISTANT_WEB_SEARCH=false."
              : `The AI provider returned an error (${res.status}).`;
    throw new AssistantError(
      "provider",
      detail ? `${hint} ${detail.slice(0, 200)}` : hint
    );
  }
  const json = (await res.json()) as ClaudeResponse;
  if (!Array.isArray(json.content) || !json.usage)
    throw new AssistantError(
      "provider",
      "The AI provider sent an unreadable reply."
    );
  return json;
}
