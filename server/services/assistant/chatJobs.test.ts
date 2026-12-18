import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../tenantState", () => ({
  tenantStateKey: () => (globalThis as any).__tenant ?? "legacy",
}));
import { AssistantError } from "./claude";
import {
  flushChats,
  getChat,
  KEEP_FINISHED_MS,
  resetChatJobs,
  startChat,
} from "./chatJobs";

const ctx = (id: number) => ({ user: { id, name: "PM" } }) as any;
const input = {
  projectId: 1,
  messages: [{ role: "user" as const, content: "How is 26-006?" }],
};
const answer = { reply: "On track.", tools: [], saved: [], sources: [] } as any;

afterEach(() => {
  resetChatJobs();
  vi.useRealTimers();
  (globalThis as any).__tenant = undefined;
});

describe("background chat turns", () => {
  it("answers at once, then hands over the result when it is done", async () => {
    let finish!: (v: unknown) => void;
    const run = vi.fn(() => new Promise<any>(r => (finish = r)));
    const { id } = startChat(ctx(1), input, run);
    expect(getChat(ctx(1), id)).toMatchObject({ status: "running" });
    finish(answer);
    await flushChats();
    expect(getChat(ctx(1), id)).toEqual({ status: "done", result: answer });
    // A lost poll can ask again.
    expect(getChat(ctx(1), id)).toMatchObject({ status: "done" });
  });

  it("one turn at a time per person, but others are not blocked", async () => {
    let finish!: (v: unknown) => void;
    startChat(ctx(1), input, () => new Promise<any>(r => (finish = r)));
    expect(() => startChat(ctx(1), input, async () => answer)).toThrow(
      /still answering/
    );
    expect(() => startChat(ctx(2), input, async () => answer)).not.toThrow();
    finish(answer);
    await flushChats();
    expect(() => startChat(ctx(1), input, async () => answer)).not.toThrow();
    await flushChats();
  });

  it("someone else's id, or another company's, finds nothing", async () => {
    const { id } = startChat(ctx(1), input, async () => answer);
    await flushChats();
    expect(() => getChat(ctx(2), id)).toThrow(/no longer available/);
    (globalThis as any).__tenant = "tenant:other";
    expect(() => getChat(ctx(1), id)).toThrow(/no longer available/);
  });

  it("passes on the assistant's own errors and hides anything else", async () => {
    const a = startChat(ctx(1), input, async () => {
      throw new AssistantError("budget", "This month's budget is used up.");
    });
    await flushChats();
    expect(getChat(ctx(1), a.id)).toEqual({
      status: "failed",
      error: { code: "budget", message: "This month's budget is used up." },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = startChat(ctx(1), input, async () => {
      throw new Error("ECONNRESET at 10.0.0.4 secret-key-xyz");
    });
    await flushChats();
    const view = getChat(ctx(1), b.id) as any;
    expect(view.status).toBe("failed");
    expect(view.error.message).not.toMatch(/ECONNRESET|secret/);
    warn.mockRestore();
  });

  it("forgets a finished answer after it expires", async () => {
    vi.useFakeTimers();
    const { id } = startChat(ctx(1), input, async () => answer);
    await flushChats();
    vi.setSystemTime(Date.now() + KEEP_FINISHED_MS + 1000);
    expect(() => getChat(ctx(1), id)).toThrow(/no longer available/);
  });
});
