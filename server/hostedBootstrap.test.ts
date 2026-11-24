import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  bootstrapSettings,
  databaseNameFor,
  ensureHostedCompany,
} from "./hostedBootstrap";

const folder = () => mkdtempSync(path.join(os.tmpdir(), "sbp-bootstrap-"));
const signIn = {
  oidcIssuer: "https://login.example.test",
  oidcClientId: "client_test",
  oidcClientSecret: "provider-secret",
};
const existing = (dataDir: string) => [
  {
    id: "pilot",
    hosts: ["old.example.test"],
    databaseUrl: "mysql://sbppilot:kept-password@db.internal:3306/sbppilot",
    storageRoot: path.join(dataDir, "companies", "pilot"),
    env: {
      APP_ID: "steelbuild-pilot",
      SESSION_SECRET: "k".repeat(64),
      OIDC_ISSUER: "https://old-login.example.test",
      OIDC_CLIENT_ID: "old",
      OIDC_CLIENT_SECRET: "old-secret",
      BOOTSTRAP_ADMIN_EMAIL: "old@example.test",
    },
  },
];

describe("hosted bootstrap settings", () => {
  it("defaults the registry to the private folder on the data volume", () => {
    expect(bootstrapSettings({ LOCAL_DATA_DIR: "/data" }).registryFile).toBe(
      path.join("/data", "private", "tenants.json")
    );
    const s = bootstrapSettings({
      BOOTSTRAP_HOST: " Pilot.Example.Test ",
      BOOTSTRAP_ADMIN_EMAIL: "Owner@Example.Test",
      BOOTSTRAP_COMPANY_ID: "",
    });
    expect(s.host).toBe("pilot.example.test");
    expect(s.adminEmail).toBe("owner@example.test");
    expect(s.companyId).toBeUndefined();
  });
  it("derives a schema name with no grant wildcards", () => {
    expect(databaseNameFor("pilot")).toBe("sbppilot");
    expect(databaseNameFor("acme-steel-co")).toBe("sbpacmesteelco");
    expect(databaseNameFor("a".repeat(60))).toHaveLength(32);
  });
});

describe("ensureHostedCompany", () => {
  it("names every missing setting and creates nothing", async () => {
    const dataDir = folder();
    const registryFile = path.join(dataDir, "private", "tenants.json");
    await expect(
      ensureHostedCompany({ dataDir, registryFile, companyId: "pilot" })
    ).rejects.toThrow(
      "Missing required settings: BOOTSTRAP_HOST, OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET"
    );
    await expect(
      ensureHostedCompany({
        dataDir,
        registryFile,
        companyId: "pilot",
        host: "pilot.example.test",
        ...signIn,
      })
    ).rejects.toThrow("BOOTSTRAP_ADMIN_DATABASE_URL");
    await expect(
      ensureHostedCompany({ dataDir, registryFile, companyId: "Bad Name" })
    ).rejects.toThrow("lowercase slug");
    await expect(
      ensureHostedCompany({ dataDir, registryFile })
    ).rejects.toThrow("no companies");
    expect(() => statSync(registryFile)).toThrow();
  });
  it("keeps an existing company's database and session secret and applies changed settings", async () => {
    const dataDir = folder();
    const registryFile = path.join(dataDir, "tenants.json");
    writeFileSync(registryFile, JSON.stringify(existing(dataDir)));
    const result = await ensureHostedCompany({
      dataDir,
      registryFile,
      companyId: "pilot",
      host: "pilot.example.test",
      ...signIn,
    });
    expect(result.created).toBe(false);
    expect(result.companies).toEqual([
      { id: "pilot", databaseUrl: existing(dataDir)[0].databaseUrl },
    ]);
    const [saved] = JSON.parse(readFileSync(registryFile, "utf8"));
    expect(saved.hosts).toEqual(["pilot.example.test"]);
    expect(saved.env.SESSION_SECRET).toBe("k".repeat(64));
    expect(saved.env.OIDC_ISSUER).toBe("https://login.example.test");
    // Removing the setting withdraws the first-administrator claim.
    expect(saved.env.BOOTSTRAP_ADMIN_EMAIL).toBeUndefined();
    if (process.platform !== "win32")
      expect(statSync(registryFile).mode & 0o777).toBe(0o600);
  });
  it("refuses to save settings the server would reject at startup", async () => {
    const dataDir = folder();
    const registryFile = path.join(dataDir, "tenants.json");
    const before = JSON.stringify(existing(dataDir));
    writeFileSync(registryFile, before);
    await expect(
      ensureHostedCompany({
        dataDir,
        registryFile,
        companyId: "pilot",
        host: "pilot.example.test",
        ...signIn,
        oidcIssuer: "http://login.example.test",
      })
    ).rejects.toThrow("HTTPS");
    expect(readFileSync(registryFile, "utf8")).toBe(before);
  });
  it("migrates an operator-built registry without changing it", async () => {
    const dataDir = folder();
    const registryFile = path.join(dataDir, "tenants.json");
    const before = JSON.stringify(existing(dataDir));
    writeFileSync(registryFile, before);
    const result = await ensureHostedCompany({ dataDir, registryFile });
    expect(result.companies.map(c => c.id)).toEqual(["pilot"]);
    expect(readFileSync(registryFile, "utf8")).toBe(before);
  });
});
