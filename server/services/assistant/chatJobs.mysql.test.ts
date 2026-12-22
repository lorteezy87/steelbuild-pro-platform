import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";

const state = vi.hoisted(() => ({ d: null as any }));
vi.mock("../../db", () => ({ db: async () => state.d }));
import { AssistantError } from "./claude";
import * as one from "./chatJobs";

const ctx = (id: number) => ({ user: { id, name: "PM" } }) as any;
const input = {
  projectId: 1,
  messages: [{ role: "user" as const, content: "How is 26-006?" }],
};
const answer = { reply: "On track.", tools: [], saved: [], sources: [] } as any;
const hang = () => {
  let finish!: (v: unknown) => void;
  const run = () => new Promise<any>(r => (finish = r));
  return { run, finish: (v: unknown) => finish(v) };
};

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("background assistant work", () => {
  const name = `keystone_chatjobs_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  /** A second app process: the same database, its own module memory. */
  let two: typeof one;

  beforeAll(async () => {
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
    state.d = drizzle(pool);
    const file = readdirSync("drizzle").find(f =>
      f.endsWith("_assistant_jobs.sql")
    );
    for (const statement of readFileSync("drizzle/" + file, "utf8").split(
      "--> statement-breakpoint"
    ))
      await pool.query(statement);
    vi.resetModules();
    two = await import("./chatJobs");
    expect(two.startChat).not.toBe(one.startChat);
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
  beforeEach(() => pool.query("DELETE FROM assistant_jobs"));

  it("another process sees the work running, then hands over the answer", async () => {
    const h = hang();
    const { id } = await one.startChat(ctx(1), input, h.run);
    expect(await two.getChat(ctx(1), id)).toMatchObject({ status: "running" });
    h.finish(answer);
    await one.flushChats();
    expect(await two.getChat(ctx(1), id)).toEqual({
      status: "done",
      result: answer,
    });
    // A lost poll can ask again.
    expect(await one.getChat(ctx(1), id)).toMatchObject({ status: "done" });
  });

  it("one turn at a time per person across processes, but others are not blocked", async () => {
    const h = hang();
    await one.startChat(ctx(1), input, h.run);
    await expect(
      two.startChat(ctx(1), input, async () => answer)
    ).rejects.toThrow(/still answering/);
    await two.startChat(ctx(2), input, async () => answer);
    h.finish(answer);
    await one.flushChats();
    await two.startChat(ctx(1), input, async () => answer);
    await two.flushChats();
  });

  it("someone else's id, or another kind of work, finds nothing", async () => {
    const { id } = await one.startChat(ctx(1), input, async () => answer);
    await one.flushChats();
    await expect(one.getChat(ctx(2), id)).rejects.toThrow(/expired/);
    await expect(one.getJob(ctx(1), "dailyDraft", id)).rejects.toThrow(
      /expired/
    );
  });

  it("passes on the assistant's own errors and hides anything else", async () => {
    const a = await one.startChat(ctx(1), input, async () => {
      throw new AssistantError("budget", "This month's budget is used up.");
    });
    await one.flushChats();
    expect(await two.getChat(ctx(1), a.id)).toEqual({
      status: "failed",
      error: { code: "budget", message: "This month's budget is used up." },
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const b = await one.startChat(ctx(1), input, async () => {
      throw new Error("ECONNRESET at 10.0.0.4 secret-key-xyz");
    });
    await one.flushChats();
    const view = (await one.getChat(ctx(1), b.id)) as any;
    expect(view.status).toBe("failed");
    expect(view.error.message).not.toMatch(/ECONNRESET|secret/);
    warn.mockRestore();
  });

  it("work whose process died is shown as interrupted and frees the person's turn", async () => {
    const h = hang();
    const { id } = await one.startChat(ctx(1), input, h.run);
    await pool.query("UPDATE assistant_jobs SET beatAt=beatAt-?", [
      one.LOST_MS + 1000,
    ]);
    expect(await two.getChat(ctx(1), id)).toMatchObject({
      status: "failed",
      error: { message: expect.stringMatching(/interrupted/) },
    });
    await two.startChat(ctx(1), input, async () => answer);
    await two.flushChats();
    h.finish(answer);
    await one.flushChats();
  });

  it("forgets a finished answer after it expires, and the sweep deletes only old rows", async () => {
    const old = await one.startChat(ctx(1), input, async () => answer);
    await one.flushChats();
    await pool.query("UPDATE assistant_jobs SET finishedAt=finishedAt-?", [
      one.KEEP_FINISHED_MS + 1000,
    ]);
    await expect(one.getChat(ctx(1), old.id)).rejects.toThrow(/expired/);
    const fresh = await one.startChat(ctx(1), input, async () => answer);
    await one.flushChats();
    await one.purgeAssistantJobs();
    const [rows] = await pool.query("SELECT id FROM assistant_jobs");
    expect(rows).toEqual([{ id: fresh.id }]);
  });
});
