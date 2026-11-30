import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withControlLock } from "./lock";

const admin = "mysql://root@127.0.0.1:33079";
const enabled = process.env.POSTING_TEST_MYSQL === admin;
const schema = `sbplock${randomBytes(3).toString("hex")}`;
const url = `${admin}/${schema}`;

describe.skipIf(!enabled)("control lock on MySQL", () => {
  let root: mysql.Connection;
  beforeAll(async () => {
    root = await mysql.createConnection(admin);
    await root.query(`CREATE DATABASE \`${schema}\``);
  });
  afterAll(async () => {
    await root.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await root.end();
  });

  it("lets one holder in at a time and frees the lock afterwards", async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>(resolve => (entered = resolve));
    const first = withControlLock(
      "test-one",
      async () => {
        entered();
        await gate;
        return "first";
      },
      { url }
    );
    await inside;
    expect(
      await withControlLock("test-one", async () => "second", { url })
    ).toEqual({
      held: false,
    });
    // A different name is a different lock.
    expect(
      await withControlLock("test-two", async () => "other", { url })
    ).toEqual({
      held: true,
      value: "other",
    });
    release();
    expect(await first).toEqual({ held: true, value: "first" });
    expect(
      await withControlLock("test-one", async () => "third", { url })
    ).toEqual({
      held: true,
      value: "third",
    });
  });

  it("waits for the holder when asked to, so the second process runs after the first", async () => {
    const order: string[] = [];
    const slow = withControlLock(
      "test-wait",
      async () => {
        await new Promise(resolve => setTimeout(resolve, 400));
        order.push("first done");
      },
      { url }
    );
    await new Promise(resolve => setTimeout(resolve, 100));
    const waiting = await withControlLock(
      "test-wait",
      async () => void order.push("second ran"),
      { url, waitSeconds: 10 }
    );
    await slow;
    expect(waiting.held).toBe(true);
    expect(order).toEqual(["first done", "second ran"]);
  });

  it("frees the lock when the work throws", async () => {
    await expect(
      withControlLock(
        "test-throw",
        async () => {
          throw new Error("boom");
        },
        { url }
      )
    ).rejects.toThrow("boom");
    expect(
      (await withControlLock("test-throw", async () => 1, { url })).held
    ).toBe(true);
  });

  it("refuses odd names and waits", async () => {
    await expect(
      withControlLock("Bad Name", async () => 1, { url })
    ).rejects.toThrow();
    await expect(
      withControlLock("ok", async () => 1, { url, waitSeconds: -1 })
    ).rejects.toThrow();
  });
});
