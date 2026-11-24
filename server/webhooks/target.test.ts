import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: m.lookup }));
vi.mock("node:https", () => ({ request: m.request }));
import { resolveWebhookTarget, postWebhook } from "./target";
beforeEach(() => vi.resetAllMocks());
it("rejects DNS resolving to private or mixed IPv4 addresses", async () => {
  m.lookup.mockResolvedValue([
    { address: "8.8.8.8", family: 4 },
    { address: "10.0.0.1", family: 4 },
  ]);
  await expect(resolveWebhookTarget("https://example.com")).rejects.toThrow(
    "non-public"
  );
  expect(m.request).not.toHaveBeenCalled();
});
it("pins the verified IP and returns redirects without following them", async () => {
  m.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
  m.request.mockImplementation((_url, options, response) => {
    options.lookup("example.com", {}, (_err: unknown, ip: string) =>
      expect(ip).toBe("8.8.8.8")
    );
    const listeners: Record<string, Function> = {};
    const req = {
      on: vi.fn().mockReturnThis(),
      destroy: vi.fn(),
      end: () => {
        response({
          statusCode: 302,
          on: (event: string, fn: Function) => {
            listeners[event] = fn;
          },
        });
        listeners.end();
      },
    };
    return req;
  });
  await expect(postWebhook("https://example.com", {}, "{}")).resolves.toEqual({
    status: 302,
    text: "",
  });
  expect(m.lookup).toHaveBeenCalledOnce();
  expect(m.request).toHaveBeenCalledOnce();
});
