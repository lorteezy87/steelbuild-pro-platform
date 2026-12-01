import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SECRET = "s".repeat(40);
const writes: unknown[] = [];
vi.mock("./_core/env", () => ({ ENV: { cookieSecret: "s".repeat(40) } }));
vi.mock("./services/prefsWrite", () => ({
  writeOverrides: async (userId: number, change: (c: object) => unknown) => {
    writes.push({ userId, next: change({}) });
  },
}));

const { registerEmailRoutes } = await import("./emailRoutes");
const { unsubscribeToken } = await import("./services/notificationEmail");

let base = "";
let server: ReturnType<ReturnType<typeof express>["listen"]>;
beforeAll(async () => {
  const app = express();
  registerEmailRoutes(app);
  server = app.listen(0);
  await new Promise(r => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

describe("unsubscribe link", () => {
  it("only shows a button when opened, so link scanners change nothing", async () => {
    const t = unsubscribeToken(42, "rfi_due", SECRET)!;
    const res = await fetch(
      `${base}/api/email/unsubscribe?t=${encodeURIComponent(t)}`
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("rfi response due emails");
    expect(writes).toHaveLength(0);
  });

  it("turns off that one category for that one person on POST", async () => {
    const t = unsubscribeToken(42, "rfi_due", SECRET)!;
    const res = await fetch(
      `${base}/api/email/unsubscribe?t=${encodeURIComponent(t)}`,
      {
        method: "POST",
      }
    );
    expect(res.status).toBe(200);
    expect(writes.at(-1)).toEqual({
      userId: 42,
      next: { notifications: { emailEvents: { rfi_due: false } } },
    });
  });

  it("turns off the digest email", async () => {
    const t = unsubscribeToken(9, "digest", SECRET)!;
    await fetch(`${base}/api/email/unsubscribe?t=${encodeURIComponent(t)}`, {
      method: "POST",
    });
    expect(writes.at(-1)).toEqual({
      userId: 9,
      next: { notifications: { emailDigest: false } },
    });
  });

  it("refuses a changed link and changes nothing", async () => {
    const before = writes.length;
    const res = await fetch(`${base}/api/email/unsubscribe?t=bad.token`, {
      method: "POST",
    });
    expect(res.status).toBe(400);
    expect(writes).toHaveLength(before);
  });
});
