import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  company: null as Record<string, unknown> | null,
  updates: [] as unknown[],
}));
vi.mock("../control/store", () => ({
  findCompanyByStripe: async () => store.company,
  getCompanyAccount: async () => store.company,
  updateCompanyBilling: async (_id: string, change: unknown) => {
    store.updates.push(change);
  },
  claimBillingEvent: async () => "claimed",
  finishBillingEvent: async () => undefined,
}));
vi.mock("../tenantRegistry", () => ({ reloadTenants: async () => undefined }));

import { setStripeFetch } from "./stripe";
import { applyStripeEvent } from "./webhook";

const sub = (id: string, status: string) => ({
  id,
  customer: "cus_1",
  status,
  metadata: { companyId: "acme" },
  items: { data: [{ quantity: 3, price: { id: "price_team" } }] },
});
const subs: Record<string, ReturnType<typeof sub>> = {};
const event = (id: string) => ({
  id: `evt_${id}`,
  type: "customer.subscription.updated",
  data: { object: { id, object: "subscription", customer: "cus_1" } },
});

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  store.updates = [];
  setStripeFetch((async (url: string) => {
    const id = decodeURIComponent(
      String(url).split("/subscriptions/")[1] ?? ""
    );
    return new Response(JSON.stringify(subs[id]), { status: 200 });
  }) as typeof fetch);
});
afterEach(() => setStripeFetch());

describe("second paid subscription for the same company", () => {
  it("keeps the stored subscription and does not overwrite it", async () => {
    subs.sub_a = sub("sub_a", "active");
    subs.sub_b = sub("sub_b", "active");
    store.company = {
      id: "acme",
      stripeSubscriptionId: "sub_a",
      subscriptionStatus: "active",
    };
    const result = await applyStripeEvent(event("sub_b") as never);
    expect(result.outcome).toBe("duplicate");
    expect(store.updates).toHaveLength(0);
  });

  it("still applies a replacement once the stored one has ended", async () => {
    subs.sub_a = sub("sub_a", "canceled");
    subs.sub_b = sub("sub_b", "active");
    store.company = {
      id: "acme",
      stripeSubscriptionId: "sub_a",
      subscriptionStatus: "active",
    };
    const result = await applyStripeEvent(event("sub_b") as never);
    expect(result.outcome).toBe("applied");
    expect(store.updates).toHaveLength(1);
  });

  it("applies changes to the stored subscription itself", async () => {
    subs.sub_a = sub("sub_a", "active");
    store.company = {
      id: "acme",
      stripeSubscriptionId: "sub_a",
      subscriptionStatus: "active",
    };
    expect((await applyStripeEvent(event("sub_a") as never)).outcome).toBe(
      "applied"
    );
  });
});
