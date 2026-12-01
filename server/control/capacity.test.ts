import { describe, expect, it } from "vitest";
import { connectionCapacity, tenantPoolConnections } from "./capacity";

const base = {
  replicas: 2,
  perCompany: 5,
  controlPerProcess: 4,
  reserve: 10,
  maxConnections: 151,
};

describe("connectionCapacity", () => {
  it("adds every company's pool in every process, the control pools and the reserve", () => {
    const c = connectionCapacity({ ...base, companies: 3 });
    // 2 x (3 x 5 + 4) + 10
    expect(c.worstCase).toBe(48);
    expect(c.headroom).toBe(103);
    // (151 - 10 - 8) / 10
    expect(c.maxCompanies).toBe(13);
    expect(c.level).toBe("ok");
  });

  it("warns from 70% and flags going over", () => {
    expect(connectionCapacity({ ...base, companies: 10 }).level).toBe("watch");
    expect(connectionCapacity({ ...base, companies: 14 }).level).toBe("over");
  });

  it("shows what a smaller pool or a bigger server buys", () => {
    expect(
      connectionCapacity({ ...base, companies: 0, perCompany: 2 }).maxCompanies
    ).toBe(33);
    expect(
      connectionCapacity({ ...base, companies: 0, maxConnections: 1000 })
        .maxCompanies
    ).toBe(98);
  });

  it("never reports a negative number of companies", () => {
    expect(
      connectionCapacity({ ...base, companies: 0, maxConnections: 10 })
        .maxCompanies
    ).toBe(0);
  });
});

describe("tenantPoolConnections", () => {
  it("defaults to 5 and accepts 1 to 20", () => {
    expect(tenantPoolConnections({})).toBe(5);
    expect(tenantPoolConnections({ TENANT_POOL_CONNECTIONS: " 3 " })).toBe(3);
    expect(() =>
      tenantPoolConnections({ TENANT_POOL_CONNECTIONS: "0" })
    ).toThrow();
    expect(() =>
      tenantPoolConnections({ TENANT_POOL_CONNECTIONS: "2.5" })
    ).toThrow();
    expect(() =>
      tenantPoolConnections({ TENANT_POOL_CONNECTIONS: "50" })
    ).toThrow();
  });
});
