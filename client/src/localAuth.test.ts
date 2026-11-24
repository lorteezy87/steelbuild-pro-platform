import { afterEach, expect, it, vi } from "vitest";
import { startLogin } from "./const";
import { authFetch } from "./lib/authFetch";
afterEach(() => vi.unstubAllGlobals());
it("expired local sessions return to the local sign-in screen", () => {
  const replace = vi.fn();
  vi.stubGlobal("window", {
    __MANUS_CONFIG__: { localMode: true },
    location: { replace },
  });
  startLogin();
  expect(replace).toHaveBeenCalledWith("/?signin=1");
});
it("local requests ignore old hosted preview tokens", async () => {
  const getItem = vi.fn(() => "webdev_app_session=stale-hosted-token");
  const fetch = vi.fn(async () => new Response("ok"));
  vi.stubGlobal("window", { __MANUS_CONFIG__: { localMode: true } });
  vi.stubGlobal("location", {
    href: "http://localhost:3107/",
    origin: "http://localhost:3107",
  });
  vi.stubGlobal("sessionStorage", { getItem });
  vi.stubGlobal("fetch", fetch);
  await authFetch("/api/drawings/rev/1/pdf");
  expect(getItem).not.toHaveBeenCalled();
  expect(fetch.mock.calls[0][1].headers.has("Authorization")).toBe(false);
});
