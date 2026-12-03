import { describe, expect, it } from "vitest";
import { reconcileSubscriptions } from "./reconcile";

const sub = (id: string, status: string) => ({ id, customer: "c", status });

describe("nightly billing reconciliation", () => {
  it("reports a company with two charging subscriptions, keeping the stored one", async () => {
    const reported: string[][] = [];
    const result = await reconcileSubscriptions({
      companies: async () => [
        {
          id: "acme",
          stripeCustomerId: "cus_a",
          stripeSubscriptionId: "sub_2",
        },
        {
          id: "beta",
          stripeCustomerId: "cus_b",
          stripeSubscriptionId: "sub_9",
        },
        { id: "trial", stripeCustomerId: null, stripeSubscriptionId: null },
      ],
      subscriptions: (async (customer: string) => ({
        data:
          customer === "cus_a"
            ? [
                sub("sub_1", "active"),
                sub("sub_2", "active"),
                sub("sub_0", "canceled"),
              ]
            : [sub("sub_9", "active")],
      })) as never,
      report: (company, kept, extra) => reported.push([company, kept, extra]),
    });
    expect(result).toEqual({ checked: 3, duplicates: ["acme"] });
    expect(reported).toEqual([["acme", "sub_2", "sub_1"]]);
  });
});
