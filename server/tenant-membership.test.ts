import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  rows: [] as any[],
  updates: [] as any[],
  insert: vi.fn(),
}));
vi.mock("./tenancy", () => ({
  sharedHosting: () => true,
  requireTenant: () => ({
    id: "alpha",
    databaseUrl: "mysql://test:test@localhost/alpha",
  }),
}));
vi.mock("./_core/env", () => ({ ENV: { ownerOpenId: "provider-owner" } }));
vi.mock("mysql2", () => ({ createPool: () => ({ on: () => undefined }) }));
vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => state.rows }) }),
    }),
    update: () => ({
      set: (value: any) => {
        state.updates.push(value);
        return { where: async () => undefined };
      },
    }),
    insert: state.insert,
  }),
}));
import { upsertUser } from "./db";

describe("shared membership provisioning is offline only", () => {
  beforeEach(() => {
    state.rows = [];
    state.updates = [];
    vi.clearAllMocks();
  });
  it("does not bootstrap the first user or link a matching email", async () => {
    await expect(
      upsertUser({ openId: "provider-owner", email: "existing@example.com" })
    ).rejects.toThrow("provisioned");
    expect(state.insert).not.toHaveBeenCalled();
    expect(state.updates).toEqual([]);
  });
  it("does not promote the configured platform owner", async () => {
    state.rows = [
      {
        id: 1,
        openId: "provider-owner",
        role: "user",
        accessType: "team_member",
        isActive: true,
      },
    ];
    await upsertUser({
      openId: "provider-owner",
      role: "admin",
      accessType: "full",
    });
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]).not.toHaveProperty("role");
    expect(state.updates[0]).not.toHaveProperty("accessType");
  });
  it("does not reactivate revoked memberships during sign-in", async () => {
    state.rows = [
      { id: 1, role: "admin", accessType: "full", isActive: false },
    ];
    await expect(
      upsertUser({ openId: "provider-owner", isActive: true })
    ).rejects.toThrow("provisioned");
    expect(state.updates).toEqual([]);
  });
});
