import { describe, expect, it } from "vitest";
import {
  billingCheck,
  keyIsRestricted,
  keyMode,
  type BillingCheckInput,
} from "./billingCheck";
import type { StripePrice } from "./stripe";

const price = (
  id: string,
  dollars: number,
  interval: "month" | "year",
  extra: Partial<StripePrice> = {}
): StripePrice => ({
  id,
  active: true,
  livemode: true,
  currency: "usd",
  unit_amount: dollars * 100,
  recurring: { interval, interval_count: 1 },
  ...extra,
});

const live: Record<string, StripePrice> = {
  p_m: price("p_m", 79, "month"),
  p_y: price("p_y", 790, "year"),
  t_m: price("t_m", 59, "month"),
  t_y: price("t_y", 590, "year"),
};

const input = (extra: Partial<BillingCheckInput> = {}): BillingCheckInput => ({
  key: "rk_live_abc",
  webhookSecretSet: true,
  configured: {
    pro: { month: "p_m", year: "p_y" },
    team: { month: "t_m", year: "t_y" },
  },
  listed: {
    pro: { month: 79, year: 790 },
    team: { month: 59, year: 590 },
  },
  purchasable: ["pro", "team"],
  companies: [],
  price: async id => {
    if (!live[id]) throw new Error(`No such price: '${id}'`);
    return live[id];
  },
  customer: async id => {
    if (id.startsWith("cus_test")) throw new Error(`No such customer: '${id}'`);
    return { id };
  },
  ...extra,
});
const problems = async (extra: Partial<BillingCheckInput>) =>
  (await billingCheck(input(extra))).lines
    .filter(l => l.level === "problem")
    .map(l => l.text);

describe("keyMode", () => {
  it("reads the mode from the prefix and never needs the rest", () => {
    expect(keyMode("sk_live_x")).toBe("live");
    expect(keyMode(" rk_live_x ")).toBe("live");
    expect(keyMode("sk_test_x")).toBe("test");
    expect(keyMode("rk_test_x")).toBe("test");
    expect(keyMode("whsec_x")).toBe("unknown");
    expect(keyMode("")).toBe("unset");
    expect(keyMode(undefined)).toBe("unset");
    expect(keyIsRestricted("rk_live_x")).toBe(true);
    expect(keyIsRestricted("sk_live_x")).toBe(false);
  });
});

describe("billingCheck", () => {
  it("passes a complete live setup and never prints the key", async () => {
    const result = await billingCheck(input());
    expect(result.mode).toBe("live");
    expect(result.problems).toBe(0);
    expect(result.lines.filter(l => l.level === "ok")).toHaveLength(6);
    expect(JSON.stringify(result)).not.toContain("rk_live_abc");
  });

  it("stops at a missing key", async () => {
    const result = await billingCheck(input({ key: "" }));
    expect(result).toMatchObject({ mode: "unset", problems: 1 });
  });

  it("flags a full secret key in live mode, and a missing webhook secret", async () => {
    expect(await problems({ key: "sk_live_abc" })).toEqual([
      expect.stringContaining("full secret key"),
    ]);
    expect(await problems({ webhookSecretSet: false })).toEqual([
      expect.stringContaining("STRIPE_WEBHOOK_SECRET is not set"),
    ]);
    // In test mode a full key is a note, not a problem.
    const test = await billingCheck(
      input({
        key: "sk_test_abc",
        price: async id => ({ ...live[id], livemode: false }),
      })
    );
    expect(test.problems).toBe(0);
    expect(test.lines.some(l => l.level === "note")).toBe(true);
  });

  it("catches test price IDs left behind a live key", async () => {
    const found = await problems({
      configured: { pro: { month: "price_test_1" }, team: { month: "t_m" } },
    });
    expect(found).toEqual([
      expect.stringContaining(
        "pro per month: Stripe does not have price price_test_1"
      ),
    ]);
    expect(
      await problems({ price: async id => ({ ...live[id], livemode: false }) })
    ).toHaveLength(4);
  });

  it("catches a price that differs from the front page, the wrong interval, an archived price and a plan with none", async () => {
    expect(
      await problems({
        listed: {
          pro: { month: 99, year: 790 },
          team: { month: 59, year: 590 },
        },
      })
    ).toEqual([
      "pro per month: Stripe charges $79 but the front page says $99.",
    ]);
    expect(
      await problems({
        configured: { pro: { month: "p_y" }, team: { month: "t_m" } },
      })
    ).toEqual([
      expect.stringContaining("bills every 1 year, not every month"),
      expect.stringContaining(
        "Stripe charges $790 but the front page says $79"
      ),
    ]);
    expect(
      await problems({
        price: async id => ({ ...live[id], active: id !== "t_y" }),
      })
    ).toEqual(["team per year: price t_y is archived in Stripe."]);
    expect(await problems({ configured: { pro: { month: "p_m" } } })).toEqual([
      "team: no price is set, so it cannot be bought.",
    ]);
  });

  it("finds companies whose stored customer was made in the other mode", async () => {
    const result = await billingCheck(
      input({
        companies: [
          {
            id: "acme",
            plan: "team",
            subscriptionStatus: "active",
            stripeCustomerId: "cus_test_1",
          },
          {
            id: "beta",
            plan: "pro",
            subscriptionStatus: "active",
            stripeCustomerId: "cus_live_1",
          },
          {
            id: "gamma",
            plan: "trial",
            subscriptionStatus: "trialing",
            stripeCustomerId: null,
          },
        ],
      })
    );
    expect(result.problems).toBe(1);
    expect(result.lines.find(l => l.level === "problem")?.text).toContain(
      "billing-unlink acme"
    );
    expect(
      result.lines.some(l => l.text.startsWith("beta: Stripe customer found"))
    ).toBe(true);
    expect(result.lines.some(l => l.text.startsWith("gamma"))).toBe(false);
  });
});
