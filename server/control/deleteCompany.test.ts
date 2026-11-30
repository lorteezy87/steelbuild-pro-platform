import { describe, expect, it, vi } from "vitest";
import {
  deleteCompany,
  type DeletionCompany,
  type DeletionDeps,
} from "./deleteCompany";

const company = (extra: Partial<DeletionCompany> = {}): DeletionCompany => ({
  id: "acme-drill",
  name: "Acme drill",
  status: "suspended",
  subscriptionStatus: "none",
  stripeSubscriptionId: null,
  databaseUrl: "mysql://sbpacmedrill:pw@db.internal:3306/sbpacmedrill",
  hosts: ["acme-drill.example.test"],
  ...extra,
});

function world(c: DeletionCompany | null, fileCount = 1201) {
  const calls: string[] = [];
  let files = Array.from({ length: fileCount }, (_, i) => ({
    key: `drawings/${i}.pdf`,
    size: 1_048_576,
  }));
  const deps: DeletionDeps = {
    company: async () => c,
    listFiles: async () => files,
    deleteFiles: vi.fn(async (_id, keys) => {
      calls.push(`files:${keys.length}`);
      files = files.filter(f => !keys.includes(f.key));
    }),
    markDeleted: vi.fn(async () => void calls.push("mark")),
    dropDatabase: vi.fn(async name => void calls.push(`drop:${name}`)),
    removeHosts: vi.fn(async () => void calls.push("hosts")),
  };
  return { deps, calls };
}

describe("deleting a company", () => {
  it("only reports when no confirmation is given", async () => {
    const { deps, calls } = world(company());
    const report = await deleteCompany("acme-drill", undefined, deps);
    expect(report).toMatchObject({
      deleted: false,
      blockers: [],
      database: "sbpacmedrill",
      files: 1201,
      fileMB: 1201,
    });
    expect(calls).toEqual([]);
  });

  it("stops serving first, then removes files in batches, then the database, then the hostnames", async () => {
    const { deps, calls } = world(company());
    const report = await deleteCompany("acme-drill", "acme-drill", deps);
    expect(report.deleted).toBe(true);
    expect(calls).toEqual([
      "mark",
      "files:500",
      "files:500",
      "files:201",
      "drop:sbpacmedrill",
      "hosts",
    ]);
  });

  it("refuses a confirmation that names another company, and touches nothing", async () => {
    const { deps, calls } = world(company());
    await expect(deleteCompany("acme-drill", "acme", deps)).rejects.toThrow(
      /--confirm acme-drill/
    );
    expect(calls).toEqual([]);
  });

  it("refuses a company that is still active, even with confirmation", async () => {
    const { deps, calls } = world(company({ status: "active" }));
    const report = await deleteCompany("acme-drill", "acme-drill", deps);
    expect(report.deleted).toBe(false);
    expect(report.blockers.join(" ")).toMatch(/Suspend it first/);
    expect(calls).toEqual([]);
  });

  it("refuses while a subscription is live", async () => {
    for (const subscriptionStatus of ["active", "trialing", "past_due"]) {
      const { deps, calls } = world(
        company({ subscriptionStatus, stripeSubscriptionId: "sub_test" })
      );
      const report = await deleteCompany("acme-drill", "acme-drill", deps);
      expect(report.blockers.join(" ")).toMatch(/Cancel the subscription/);
      expect(calls).toEqual([]);
    }
    const { deps } = world(
      company({
        subscriptionStatus: "canceled",
        stripeSubscriptionId: "sub_test",
      })
    );
    expect(
      (await deleteCompany("acme-drill", "acme-drill", deps)).deleted
    ).toBe(true);
  });

  it("never drops a database that does not carry the company's own name", async () => {
    const { deps, calls } = world(
      company({ databaseUrl: "mysql://u:pw@db.internal:3306/railway" }),
      2
    );
    const report = await deleteCompany("acme-drill", "acme-drill", deps);
    expect(report).toMatchObject({ deleted: true, database: null });
    expect(report.leftInPlace.join(" ")).toMatch(/not dropped/);
    expect(calls).toEqual(["mark", "files:2", "hosts"]);
  });

  it("keeps the database if files are still in the bucket afterwards", async () => {
    const { deps, calls } = world(company(), 3);
    deps.deleteFiles = vi.fn(async () => void calls.push("files:failed"));
    await expect(
      deleteCompany("acme-drill", "acme-drill", deps)
    ).rejects.toThrow(/still in the bucket/);
    expect(calls).toEqual(["mark", "files:failed"]);
  });

  it("refuses a second deletion and an unknown company", async () => {
    const { deps, calls } = world(company({ status: "deleted" }));
    const report = await deleteCompany("acme-drill", "acme-drill", deps);
    expect(report.blockers).toEqual(["It is already deleted."]);
    expect(calls).toEqual([]);
    await expect(
      deleteCompany("nobody", "nobody", world(null).deps)
    ).rejects.toThrow(/Unknown company/);
  });
});
