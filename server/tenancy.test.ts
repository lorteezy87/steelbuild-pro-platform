import { afterEach, describe, expect, it, vi } from "vitest";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  validateTenants,
  runWithTenant,
  requireTenant,
  tenantEnvironment,
} from "./tenancy";
import { assertTenantGrants } from "./tenantStartup";
const fixture = (id: string) => ({
  id,
  hosts: [`${id}.example.test`],
  databaseUrl: `mysql://${id}:${encodeURIComponent("fixture-only")}@127.0.0.1/${id}`,
  storageRoot: path.join(tmpdir(), "company-fixtures", id),
  env: {
    MANUS_PROJECT_ID: "fixture-provider",
    MANUS_JWT_SECRET: id.repeat(32),
  },
});
afterEach(() => vi.unstubAllEnvs());
describe("company boundary configuration", () => {
  it("requires separate schema, account, host, secret and non-nested roots", () => {
    const a = fixture("alpha"),
      b = fixture("beta");
    expect(validateTenants([a, b])).toHaveLength(2);
    for (const changed of [
      { ...b, databaseUrl: a.databaseUrl },
      { ...b, hosts: a.hosts },
      { ...b, storageRoot: a.storageRoot },
      { ...b, storageRoot: path.join(a.storageRoot, "nested") },
      { ...b, env: a.env },
    ])
      expect(() => validateTenants([a, changed])).toThrow();
    expect(() =>
      validateTenants([
        { ...a, databaseUrl: a.databaseUrl.replace("alpha:", "root:") },
      ])
    ).toThrow();
    expect(() =>
      validateTenants([{ ...a, databaseUrl: a.databaseUrl + "_" }])
    ).toThrow();
    expect(() =>
      validateTenants([
        { ...a, env: { ...a.env, MANUS_API_KEY: "synthetic-shared-key" } },
        { ...b, env: { ...b.env, MANUS_API_KEY: "synthetic-shared-key" } },
      ])
    ).toThrow();
  });
  it("does not inherit global integration credentials or missing company context", async () => {
    vi.stubEnv("SHARED_HOSTING", "true");
    vi.stubEnv("MANUS_API_KEY", "global-must-not-leak");
    expect(() => tenantEnvironment()).toThrow();
    const [a, b] = validateTenants([fixture("alpha"), fixture("beta")]);
    const seen = await Promise.all(
      [a, b].map(t =>
        runWithTenant(t, async () => {
          await new Promise(r => setTimeout(r, t.id === "alpha" ? 8 : 1));
          return [requireTenant().id, tenantEnvironment().MANUS_API_KEY];
        })
      )
    );
    expect(seen).toEqual([
      ["alpha", undefined],
      ["beta", undefined],
    ]);
    expect(() => requireTenant()).toThrow();
  });
  it("refuses global, foreign-schema, role and grant-option permissions", () => {
    const t = fixture("alpha");
    assertTenantGrants(
      [
        "GRANT USAGE ON *.* TO `alpha`@`%`",
        "GRANT ALL PRIVILEGES ON `alpha`.* TO `alpha`@`%`",
      ],
      t
    );
    for (const grant of [
      "GRANT ALL PRIVILEGES ON *.* TO `alpha`@`%`",
      "GRANT SELECT ON `beta`.* TO `alpha`@`%`",
      "GRANT `platform_operator` TO `alpha`@`%`",
      "GRANT ALL PRIVILEGES ON `alpha`.* TO `alpha`@`%` WITH GRANT OPTION",
    ])
      expect(() => assertTenantGrants([grant], t)).toThrow();
  });
});
