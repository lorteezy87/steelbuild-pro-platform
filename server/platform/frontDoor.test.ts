import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const companies = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("../control/store", () => ({
  controlEnabled: () => true,
  listServedCompanies: async () => companies.list,
}));
vi.mock("../tenancy", async original => ({
  ...(await original<typeof import("../tenancy")>()),
  sharedHosting: () => true,
  configuredTenants: () => [],
}));
vi.mock("../billing/webhook", () => ({
  registerStripeWebhook: () => undefined,
}));

import { findWorkspaces, platformHosts, setWorkspaceLookup } from "./frontDoor";
import { registerPlatform } from "./routes";

const company = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  status: "active",
  hosts: [`${id}.example.test`],
  billingEmail: null,
  config: { databaseUrl: `mysql://x/${id}` },
  ...over,
});

describe("the front door", () => {
  const saved = { ...process.env };
  let server: http.Server;
  let port: number;
  const get = (host: string, path: string) =>
    new Promise<{ status: number; location?: string; text: string }>(
      (resolve, reject) => {
        const req = http.request(
          { port, path, method: "GET", headers: { host } },
          res => {
            let text = "";
            res.on("data", c => (text += c));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                location: res.headers.location,
                text,
              })
            );
          }
        );
        req.on("error", reject);
        req.end();
      }
    );

  beforeAll(async () => {
    Object.assign(process.env, {
      SHARED_HOSTING: "true",
      PLATFORM_HOST: "start.example.test",
      PLATFORM_ALIASES: " example.test, WWW.example.test ,bad host,",
    });
    delete process.env.OIDC_ISSUER;
    const app = express();
    registerPlatform(app);
    app.use((_req, res) => void res.status(418).send("company routing"));
    server = app.listen(0);
    port = (server.address() as AddressInfo).port;
  });
  afterEach(() => setWorkspaceLookup(null));
  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  it("treats the main host and every valid alias as the service itself", async () => {
    expect(platformHosts()).toEqual([
      "start.example.test",
      "example.test",
      "www.example.test",
    ]);
    // The www address is still the service, but its pages move to the bare domain for good, so search
    // engines keep one address.
    const www = await get("www.example.test", "/");
    expect(www.status).toBe(301);
    expect(www.location).toBe("https://example.test/");
    expect((await get("www.example.test", "/api/health")).status).toBe(200);
    for (const host of platformHosts().filter(h => !h.startsWith("www."))) {
      const page = await get(host, "/");
      expect(page.status).toBe(200);
      expect(page.text).toContain('href="/signin"');
      // The front page is the one platform page search engines may index.
      expect(page.text).not.toContain("noindex");
    }
    // The page's fonts and icon come from this host and nowhere else.
    expect((await get("example.test", "/site/icon.png")).status).toBe(200);
    expect(
      (
        await get(
          "example.test",
          "/site/fonts/barlow-condensed-latin-700.woff2"
        )
      ).status
    ).toBe(200);
    expect((await get("example.test", "/site/missing.woff2")).status).toBe(404);
    // Any other hostname still goes to company routing.
    expect((await get("acme.example.test", "/")).status).toBe(418);
  });

  it("sends /pricing to the front page, where pricing opens", async () => {
    // Directories and referral links ask for a pricing address; the prices live on the front page.
    for (const path of ["/pricing", "/pricing/"]) {
      const page = await get("example.test", path);
      expect(page.status).toBe(302);
      expect(page.location).toBe("/");
    }
  });

  it("serves the parallax landing bundle with its own policy", async () => {
    const page = await get("example.test", "/");
    expect(page.text).toContain(
      '<script type="module" crossorigin src="/site/landing/assets/'
    );
    for (const path of [
      "/site/landing/icon.png",
      "/site/landing/parallax/s1-scene.webp",
      "/site/landing/fonts/font-01.woff2",
      "/site/screens/overview.webp",
    ])
      expect((await get("example.test", path)).status).toBe(200);
    expect(
      (await get("example.test", "/site/landing/assets/missing.js")).status
    ).toBe(404);
  });

  it("does not offer signup when signup is closed, and fails closed without a provider", async () => {
    const page = await get("example.test", "/");
    expect(page.text).not.toContain("/signup");
    const signin = await get("example.test", "/signin");
    expect(signin.status).toBe(503);
    expect(signin.text).toContain("Sign-in did not finish");
    expect(
      (await get("example.test", "/api/oidc/callback?code=x")).status
    ).toBe(503);
  });

  it("finds the companies a proven identity can enter", async () => {
    companies.list = [
      company("acme"),
      company("bolt"),
      company("gone", { status: "suspended" }),
      company("fresh", { billingEmail: "Owner@New.test" }),
      company("down"),
    ];
    setWorkspaceLookup(async (url, openId) => {
      if (url.endsWith("/down")) throw new Error("unreachable");
      return openId === "oidc:member" && url.endsWith("/acme");
    });
    // A member is sent to the one company that knows them; suspended and unreachable ones are skipped.
    expect(
      await findWorkspaces({ openId: "oidc:member", verifiedEmail: null })
    ).toEqual([
      {
        id: "acme",
        name: "ACME",
        url: "https://acme.example.test/api/auth/login",
      },
    ]);
    // Someone who just created a company is matched on the verified address the signup recorded.
    expect(
      (
        await findWorkspaces({
          openId: "oidc:new",
          verifiedEmail: "owner@new.test",
        })
      ).map(w => w.id)
    ).toEqual(["fresh"]);
    // An unverified address matches nothing.
    expect(
      await findWorkspaces({ openId: "oidc:new", verifiedEmail: null })
    ).toEqual([]);
  });
});
