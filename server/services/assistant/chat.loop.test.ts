import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  usage: [] as any[],
  toolCalls: [] as any[],
}));
vi.mock("../../db", () => ({
  db: async () => ({
    select: () => ({ from: () => ({ where: async () => [{ usd: 1.25 }] }) }),
    insert: () => ({
      values: async (row: unknown) => void state.usage.push(row),
    }),
  }),
}));
vi.mock("../calendars", () => ({ orgToday: async () => "2026-11-22" }));
vi.mock("../../bootstrap", () => ({
  getSetting: async () => ({ timezone: "America/Phoenix" }),
}));
vi.mock("./memory", async importOriginal => ({
  ...(await importOriginal<typeof import("./memory")>()),
  loadMemory: async () => ({ ok: true, rows: [] }),
}));
vi.mock("./tools", async importOriginal => {
  const real = await importOriginal<typeof import("./tools")>();
  return {
    ...real,
    runTool: async (_ctx: unknown, name: string, input: unknown) => {
      state.toolCalls.push({ name, input });
      if (name === "job_overview")
        return {
          text: JSON.stringify({ id: 330001, code: "26-006", name: "Harbor" }),
          isError: false,
        };
      if (name === "read_drawing")
        return {
          text: JSON.stringify({
            found: true,
            sheetNumber: "K3203",
            text: "ST3009 9 EQ TREADS",
          }),
          isError: false,
        };
      return { text: "Lookup failed: You do not have access", isError: true };
    },
  };
});
import { resetWebSearchRefusal, runChat } from "./chat";
import { assistantConfig } from "./config";

const ctx = { user: { id: 1, name: "Nick" } } as any;
const config = assistantConfig({ ANTHROPIC_API_KEY: "test-key" });
const usage = (extra: object = {}) => ({
  input_tokens: 100,
  output_tokens: 50,
  ...extra,
});
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
/** A scripted provider: answers in order and records what it was sent. */
function provider(...answers: Array<{ status?: number; body: unknown }>) {
  const sent: any[] = [];
  const fetchImpl = vi.fn(async (_url: unknown, init: any) => {
    sent.push(JSON.parse(init.body));
    const next = answers[Math.min(sent.length - 1, answers.length - 1)];
    return reply(next.body, next.status);
  });
  return { sent, fetchImpl: fetchImpl as unknown as typeof fetch };
}
const ask = (
  text: string,
  fetchImpl: typeof fetch,
  extra: Partial<typeof config> = {}
) =>
  runChat(
    ctx,
    { projectId: 330001, messages: [{ role: "user", content: text }] },
    { fetchImpl, config: { ...config, ...extra } }
  );

describe("one assistant turn", () => {
  beforeEach(() => {
    state.usage.length = 0;
    state.toolCalls.length = 0;
    resetWebSearchRefusal();
  });

  it("looks things up, continues a paused web search, and returns the answer with its sources", async () => {
    const toolTurn = [
      { type: "text", text: "Reading the sheet." },
      {
        type: "tool_use",
        id: "t1",
        name: "read_drawing",
        input: { sheetNumber: "K3203", search: "ST3009" },
      },
    ];
    const paused = [
      {
        type: "server_tool_use",
        id: "s1",
        name: "web_search",
        input: { query: "AISC stair tread tolerance" },
      },
      {
        type: "web_search_tool_result",
        tool_use_id: "s1",
        content: [
          {
            type: "web_search_result",
            url: "https://www.aisc.org/a",
            title: "AISC",
            encrypted_content: "ENC",
          },
        ],
      },
    ];
    const final = [
      { type: "text", text: "K3203 shows 9 equal treads on ST3009. " },
      {
        type: "text",
        text: "Count them at delivery.",
        citations: [
          {
            type: "web_search_result_location",
            url: "https://www.aisc.org/a",
            title: "AISC",
          },
        ],
      },
    ];
    const { sent, fetchImpl } = provider(
      {
        body: {
          content: toolTurn,
          stop_reason: "tool_use",
          usage: usage({ cache_creation_input_tokens: 9_000 }),
          model: "m",
        },
      },
      {
        body: {
          content: paused,
          stop_reason: "pause_turn",
          usage: usage({
            cache_read_input_tokens: 9_000,
            server_tool_use: { web_search_requests: 1 },
          }),
          model: "m",
        },
      },
      {
        body: {
          content: final,
          stop_reason: "end_turn",
          usage: usage({ cache_read_input_tokens: 9_500 }),
          model: "m",
        },
      }
    );
    const result = await ask("How many treads on ST3009?", fetchImpl);

    expect(result.reply).toBe(
      "K3203 shows 9 equal treads on ST3009. Count them at delivery."
    );
    expect(result.sources).toEqual([
      { title: "AISC", url: "https://www.aisc.org/a" },
    ]);
    expect(result.tools).toEqual(["Read drawing", "Web search"]);
    expect(state.toolCalls.map(call => call.name)).toEqual([
      "job_overview",
      "read_drawing",
    ]);

    // Request shape: fixed rules cached apart from the per-turn context, whole conversation cached, web search offered.
    expect(sent).toHaveLength(3);
    expect(sent[0].cache_control).toEqual({ type: "ephemeral" });
    expect(sent[0].system).toHaveLength(2);
    expect(sent[0].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(sent[0].system[1].cache_control).toBeUndefined();
    expect(sent[0].system[1].text).toContain("Nick");
    expect(sent[0].system[1].text).toContain('"code":"26-006"');
    expect(sent[0].system[0].text).not.toContain("Nick");
    expect(sent[0].tools.at(-1)).toMatchObject({
      type: "web_search_20250305",
      max_uses: 4,
    });
    expect(sent[0].system).toEqual(sent[2].system);
    // Round 2 carries the tool call and its result; round 3 hands the paused content back unchanged.
    expect(sent[1].messages).toEqual([
      { role: "user", content: "How many treads on ST3009?" },
      { role: "assistant", content: toolTurn },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: expect.stringContaining("9 EQ TREADS"),
          },
        ],
      },
    ]);
    expect(sent[2].messages.at(-1)).toEqual({
      role: "assistant",
      content: paused,
    });

    // Every call is recorded with its own cost; the search is billed once.
    expect(state.usage).toHaveLength(3);
    expect(state.usage.map(row => row.inputTokens)).toEqual([
      9_100, 9_100, 9_600,
    ]);
    expect(state.usage[1].costUsd).toBeCloseTo(
      (100 + 9_000 * 0.1) * 3e-6 + 50 * 15e-6 + 0.01,
      6
    );
    expect(result.spend).toMatchObject({ month: "2026-11", budgetUsd: 50 });
    expect(result.spend.usedUsd).toBeGreaterThan(1.25);
  });

  it("relays a lookup the user has no access to, as an error result, without retrying it", async () => {
    const { sent, fetchImpl } = provider(
      {
        body: {
          content: [
            { type: "tool_use", id: "t1", name: "job_financials", input: {} },
          ],
          stop_reason: "tool_use",
          usage: usage(),
          model: "m",
        },
      },
      {
        body: {
          content: [
            {
              type: "text",
              text: "You do not have financial access on this job.",
            },
          ],
          stop_reason: "end_turn",
          usage: usage(),
          model: "m",
        },
      }
    );
    const result = await ask("What is the margin?", fetchImpl);
    expect(sent[1].messages.at(-1).content[0]).toMatchObject({
      type: "tool_result",
      is_error: true,
    });
    expect(result.reply).toContain("do not have financial access");
    expect(
      state.toolCalls.filter(call => call.name === "job_financials")
    ).toHaveLength(1);
  });

  it("carries on without web search when the API account has it turned off", async () => {
    const { sent, fetchImpl } = provider(
      {
        status: 400,
        body: {
          error: {
            type: "invalid_request_error",
            message: "Web search is not enabled for this organization.",
          },
        },
      },
      {
        body: {
          content: [
            {
              type: "text",
              text: "Subpart R requires two bolts per connection before release.",
            },
          ],
          stop_reason: "end_turn",
          usage: usage(),
          model: "m",
        },
      }
    );
    const result = await ask(
      "When can we cut the hoist line loose?",
      fetchImpl
    );
    expect(result.reply).toContain("two bolts");
    expect(sent[0].tools.some((tool: any) => tool.name === "web_search")).toBe(
      true
    );
    expect(sent[1].tools.some((tool: any) => tool.name === "web_search")).toBe(
      false
    );
    expect(sent[1].system[0].text).toContain("you have no web access here");
    // It is remembered, so the next question does not pay for a refused request first.
    const again = provider({
      body: {
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        usage: usage(),
        model: "m",
      },
    });
    await ask("And for columns?", again.fetchImpl);
    expect(again.sent).toHaveLength(1);
    expect(
      again.sent[0].tools.some((tool: any) => tool.name === "web_search")
    ).toBe(false);
  });

  it("stops after the round limit and says when an answer was cut for length", async () => {
    const loop = provider({
      body: {
        content: [
          {
            type: "tool_use",
            id: "t",
            name: "read_drawing",
            input: { sheetNumber: "E1" },
          },
        ],
        stop_reason: "tool_use",
        usage: usage(),
        model: "m",
      },
    });
    const stuck = await ask("Read every sheet", loop.fetchImpl, {
      maxToolRounds: 2,
    });
    expect(loop.sent).toHaveLength(3);
    expect(stuck.reply).toMatch(/ran out of lookups/);

    const long = provider({
      body: {
        content: [{ type: "text", text: "1. First point" }],
        stop_reason: "max_tokens",
        usage: usage(),
        model: "m",
      },
    });
    expect((await ask("Write the full report", long.fetchImpl)).reply).toMatch(
      /First point\n\n\(The answer hit the length limit/
    );
  });

  it("refuses other accounts and stops at the monthly budget before calling the provider", async () => {
    const { fetchImpl } = provider({ body: {} });
    await expect(
      runChat(
        { user: { id: 2, name: "x" } } as any,
        { projectId: null, messages: [{ role: "user", content: "hi" }] },
        { fetchImpl, config }
      )
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      ask("hi", fetchImpl, { monthlyBudgetUsd: 1 })
    ).rejects.toMatchObject({ code: "budget" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
