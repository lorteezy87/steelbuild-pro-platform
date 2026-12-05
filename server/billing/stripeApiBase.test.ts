import { describe, expect, it } from "vitest";
import { stripeApiBase } from "./stripe";

const STRIPE = "https://api.stripe.com/v1";
const env = (values: Record<string, string>) => values as NodeJS.ProcessEnv;

describe("where billing calls go", () => {
  it("is Stripe unless told otherwise", () => {
    expect(stripeApiBase(env({ STRIPE_SECRET_KEY: "sk_live_x" }))).toBe(STRIPE);
  });

  it("accepts a stand-in only for a test key on this machine", () => {
    expect(
      stripeApiBase(
        env({
          STRIPE_SECRET_KEY: "sk_test_x",
          STRIPE_API_BASE: "http://127.0.0.1:4010/v1/",
        })
      )
    ).toBe("http://127.0.0.1:4010/v1");
  });

  it("never redirects a live key", () => {
    for (const key of ["sk_live_x", "rk_live_x", ""])
      expect(
        stripeApiBase(
          env({
            STRIPE_SECRET_KEY: key,
            STRIPE_API_BASE: "http://127.0.0.1:4010/v1",
          })
        )
      ).toBe(STRIPE);
  });

  it("never sends a test key to another machine", () => {
    for (const base of [
      "https://evil.example/v1",
      "http://evil.example/v1",
      "http://127.0.0.1.evil.example/v1",
      "http://user:pass@127.0.0.1:4010/v1",
      "https://127.0.0.1:4010/v1",
      "not an address",
    ])
      expect(
        stripeApiBase(
          env({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_API_BASE: base })
        )
      ).toBe(STRIPE);
  });
});
