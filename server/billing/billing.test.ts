import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { CompanyAccount } from "../control/store";
import { seal, unseal } from "../control/crypto";
import {
  accessFor,
  assertAllowed,
  httpAccessError,
  fieldSeatLimit,
  seatLimit,
} from "./entitlements";
import { seatKindOf } from "../../shared/plans";
import { planCatalog, planForPrice, planPrices } from "./plans";
import { encodeForm, StripeError, verifyWebhook } from "./stripe";
import { billingFromSubscription, eventReferences } from "./webhook";

const account = (change: Partial<CompanyAccount> = {}): CompanyAccount => ({
  id: "acme",
  name: "Acme Erectors",
  status: "active",
  plan: "team",
  seats: 4,
  subscriptionStatus: "active",
  trialEndsAt: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  billingEmail: null,
  ...change,
});
const now = new Date("2026-12-01T12:00:00Z");
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("sealed company configuration", () => {
  const key = Buffer.alloc(32, 7);
  it("round-trips and hides the content", () => {
    const sealed = seal({ databaseUrl: "mysql://a:secret@h/db" }, key);
    expect(sealed).not.toContain("secret");
    expect(unseal(sealed, key)).toEqual({
      databaseUrl: "mysql://a:secret@h/db",
    });
  });
  it("refuses a different key or altered data without echoing it", () => {
    const sealed = seal({ a: 1 }, key);
    expect(() => unseal(sealed, Buffer.alloc(32, 8))).toThrow(/control key/);
    const parts = sealed.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
    expect(() => unseal(parts.join("."), key)).toThrow(/control key/);
    expect(() => unseal("nonsense", key)).toThrow(/not readable/);
  });
});

describe("plan catalog", () => {
  it("applies overrides and rejects anything malformed", () => {
    process.env.PLAN_OVERRIDES = JSON.stringify({
      pro: { seats: 2, modules: ["assistant", "financials"] },
      team: { assistantBudgetUsd: 75 },
    });
    expect(planCatalog().pro.seats).toBe(2);
    expect(planCatalog().pro.modules).toEqual(["assistant", "financials"]);
    expect(planCatalog().team.assistantBudgetUsd).toBe(75);
    expect(planCatalog().team.minSeats).toBe(3);
    expect(planCatalog().enterprise.minSeats).toBe(10);
    process.env.PLAN_OVERRIDES = JSON.stringify({ team: { minSeats: 2 } });
    expect(planCatalog().team.minSeats).toBe(2);
    for (const bad of [
      "{",
      "[]",
      '{"gold":{}}',
      '{"pro":{"seats":0}}',
      '{"pro":{"modules":["payroll"]}}',
      '{"pro":{"purchasable":false}}',
      '{"pro":{"assistantBudgetUsd":-1}}',
      '{"team":{"minSeats":0}}',
    ]) {
      process.env.PLAN_OVERRIDES = bad;
      expect(() => planCatalog(), bad).toThrow(/PLAN_OVERRIDES/);
    }
  });
  it("maps Stripe prices to purchasable plans only", () => {
    process.env.STRIPE_PRICE_PRO = "price_pro";
    process.env.STRIPE_PRICE_TEAM = "price_team";
    process.env.STRIPE_PRICE_TRIAL = "price_trial";
    process.env.STRIPE_PRICE_TEAM_ANNUAL = "price_team_year";
    process.env.STRIPE_PRICE_ENTERPRISE_ANNUAL = "price_ent_year";
    expect(planPrices()).toEqual({
      pro: { month: "price_pro" },
      team: { month: "price_team", year: "price_team_year" },
      enterprise: { year: "price_ent_year" },
    });
    expect(planForPrice("price_team_year")).toBe("team");
    expect(planForPrice("price_ent_year")).toBe("enterprise");
    expect(planForPrice("price_team")).toBe("team");
    expect(planForPrice("price_trial")).toBeNull();
    expect(planForPrice(undefined)).toBeNull();
  });
});

describe("entitlements", () => {
  it("decides access from plan and subscription state", () => {
    expect(accessFor(account(), now)).toBe("full");
    expect(accessFor(account({ subscriptionStatus: "past_due" }), now)).toBe(
      "full"
    );
    for (const status of ["canceled", "unpaid", "incomplete", "paused", "none"])
      expect(accessFor(account({ subscriptionStatus: status }), now)).toBe(
        "read_only"
      );
    expect(accessFor(account({ status: "suspended" }), now)).toBe("blocked");
    expect(
      accessFor(account({ plan: "internal", subscriptionStatus: "none" }), now)
    ).toBe("full");
    const trial = { plan: "trial" as const, subscriptionStatus: "trialing" };
    expect(
      accessFor(
        account({ ...trial, trialEndsAt: new Date("2026-12-02T00:00:00Z") }),
        now
      )
    ).toBe("full");
    expect(
      accessFor(
        account({ ...trial, trialEndsAt: new Date("2026-11-30T00:00:00Z") }),
        now
      )
    ).toBe("read_only");
    expect(accessFor(account({ ...trial, trialEndsAt: null }), now)).toBe(
      "read_only"
    );
  });
  it("counts seats by plan", () => {
    expect(seatLimit(account({ plan: "team", seats: 4 }))).toBe(4);
    expect(seatLimit(account({ plan: "team", seats: 0 }))).toBe(1);
    expect(seatLimit(account({ plan: "pro", seats: 9 }))).toBe(1);
    expect(seatLimit(account({ plan: "internal" }))).toBeNull();
  });
  it("allows ten field sign-ins for each office seat, and ten on the trial", () => {
    expect(fieldSeatLimit(account({ plan: "pro", seats: 9 }))).toBe(10);
    expect(fieldSeatLimit(account({ plan: "team", seats: 3 }))).toBe(30);
    expect(fieldSeatLimit(account({ plan: "enterprise", seats: 12 }))).toBe(
      120
    );
    expect(fieldSeatLimit(account({ plan: "trial" }))).toBe(10);
    expect(fieldSeatLimit(account({ plan: "internal" }))).toBeNull();
    expect(
      planCatalog({ PLAN_OVERRIDES: '{"team":{"fieldSeats":0}}' }).team
        .fieldSeats
    ).toBe(0);
    expect(() =>
      planCatalog({ PLAN_OVERRIDES: '{"team":{"fieldSeats":-1}}' })
    ).toThrow(/fieldSeats/);
  });
  it("puts crew on field sign-ins and everyone who can see money or approve on office seats", () => {
    const person = (accessType: string, role = "user", isActive = true) =>
      seatKindOf({ accessType, role, isActive });
    expect(person("team_member")).toBe("field");
    expect(person("timesheet")).toBe("field");
    expect(person("full")).toBe("office");
    expect(person("app_only")).toBe("office");
    // An administrator bypasses the access-type caps, so is never a free sign-in.
    expect(person("team_member", "admin")).toBe("office");
    expect(person("passive")).toBeNull();
    expect(person("full", "user", false)).toBeNull();
  });
  it("blocks changes for a lapsed company but keeps reading and billing open", () => {
    const lapsed = account({ subscriptionStatus: "canceled" });
    expect(() =>
      assertAllowed(lapsed, { path: "tasks.update", type: "mutation" }, now)
    ).toThrow(/subscription is not active/);
    assertAllowed(lapsed, { path: "tasks.list", type: "query" }, now);
    assertAllowed(lapsed, { path: "billing.checkout", type: "mutation" }, now);
    assertAllowed(lapsed, { path: "prefs.set", type: "mutation" }, now);
    assertAllowed(lapsed, { path: "auth.logout", type: "mutation" }, now);
  });
  it("blocks a suspended company except billing and sign-out", () => {
    const suspended = account({ status: "suspended" });
    expect(() =>
      assertAllowed(suspended, { path: "tasks.list", type: "query" }, now)
    ).toThrow(/suspended/);
    assertAllowed(suspended, { path: "billing.status", type: "query" }, now);
    assertAllowed(suspended, { path: "auth.logout", type: "mutation" }, now);
  });
  it("gates modules by plan, on reads as well as writes", () => {
    const pro = account({ plan: "pro" });
    assertAllowed(pro, { path: "financials.summary", type: "query" }, now);
    assertAllowed(pro, { path: "sov.list", type: "query" }, now);
    expect(() =>
      assertAllowed(pro, { path: "model.get", type: "query" }, now)
    ).toThrow(/not included in the Pro plan/);
    expect(() =>
      assertAllowed(pro, { path: "integration.tokens", type: "query" }, now)
    ).toThrow(/not included in the Pro plan/);
    assertAllowed(pro, { path: "assistant.chat", type: "mutation" }, now);
    assertAllowed(pro, { path: "tasks.update", type: "mutation" }, now);
    assertAllowed(
      account({ plan: "team" }),
      { path: "financials.summary", type: "query" },
      now
    );
    expect(() =>
      assertAllowed(
        account({ plan: "team" }),
        { path: "integration.list", type: "query" },
        now
      )
    ).toThrow(/not included/);
  });
  it("applies the same rules to uploads, downloads and the REST API", () => {
    const lapsed = account({ subscriptionStatus: "canceled" });
    expect(httpAccessError({ method: "GET" }, lapsed, now)).toBeNull();
    expect(httpAccessError({ method: "POST" }, lapsed, now)).toMatchObject({
      status: 403,
    });
    expect(
      httpAccessError({ method: "GET" }, account({ status: "suspended" }), now)
    ).toMatchObject({ status: 403 });
    expect(
      httpAccessError({ method: "GET", module: "integrations" }, account(), now)
        ?.error
    ).toMatch(/not included in the Team plan/);
    expect(
      httpAccessError(
        { method: "POST", module: "integrations" },
        account({ plan: "enterprise" }),
        now
      )
    ).toBeNull();
    expect(httpAccessError({ method: "DELETE" }, null, now)).toBeNull();
  });
  it("applies no limits where plans are not in use", () => {
    assertAllowed(null, { path: "financials.summary", type: "mutation" }, now);
  });
});

describe("Stripe client helpers", () => {
  it("encodes nested parameters the way Stripe expects", () => {
    expect(
      encodeForm({
        mode: "subscription",
        line_items: { "0": { price: "price_1", quantity: 3 } },
        metadata: { companyId: "acme" },
        skip: undefined,
      })
    ).toBe(
      "mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=3&metadata%5BcompanyId%5D=acme"
    );
  });
  const secret = "whsec_test";
  const body = Buffer.from(
    JSON.stringify({ id: "evt_1", type: "invoice.paid", data: { object: {} } })
  );
  const sign = (t: number, payload = body, key = secret) =>
    `t=${t},v1=${createHmac("sha256", key).update(`${t}.`).update(payload).digest("hex")}`;
  const at = 1_800_000_000;
  it("accepts a correctly signed event", () => {
    expect(verifyWebhook(body, sign(at), secret, at * 1000).id).toBe("evt_1");
    // Stripe sends both secrets' signatures while a secret is being rolled.
    expect(
      verifyWebhook(
        body,
        `${sign(at, body, "old")},${sign(at).split(",")[1]}`,
        secret,
        at * 1000
      ).id
    ).toBe("evt_1");
  });
  it("rejects a wrong secret, an altered body, a stale timestamp and a missing header", () => {
    const check = (fn: () => unknown, message: RegExp) => {
      expect(fn).toThrow(StripeError);
      expect(fn).toThrow(message);
    };
    check(
      () => verifyWebhook(body, sign(at, body, "other"), secret, at * 1000),
      /does not match/
    );
    check(
      () =>
        verifyWebhook(
          Buffer.from(body.toString().replace("evt_1", "evt_2")),
          sign(at),
          secret,
          at * 1000
        ),
      /does not match/
    );
    check(
      () => verifyWebhook(body, sign(at), secret, (at + 301) * 1000),
      /outside the allowed window/
    );
    check(() => verifyWebhook(body, undefined, secret, at * 1000), /Missing/);
    check(
      () => verifyWebhook(body, `t=${at},v1=zz`, secret, at * 1000),
      /does not match/
    );
  });
});

describe("Stripe event mapping", () => {
  it("finds the subscription in each event shape", () => {
    const event = (type: string, object: Record<string, unknown>) => ({
      id: "evt",
      type,
      data: { object },
    });
    expect(
      eventReferences(
        event("customer.subscription.updated", {
          id: "sub_1",
          customer: "cus_1",
        })
      ).subscriptionId
    ).toBe("sub_1");
    expect(
      eventReferences(
        event("checkout.session.completed", {
          subscription: "sub_2",
          customer: "cus_1",
          client_reference_id: "acme",
        })
      )
    ).toEqual({
      subscriptionId: "sub_2",
      customerId: "cus_1",
      companyId: "acme",
    });
    expect(
      eventReferences(
        event("invoice.payment_failed", { subscription: "sub_3" })
      ).subscriptionId
    ).toBe("sub_3");
    expect(
      eventReferences(
        event("invoice.paid", {
          parent: { subscription_details: { subscription: "sub_4" } },
        })
      ).subscriptionId
    ).toBe("sub_4");
    expect(
      eventReferences(event("invoice.paid", {})).subscriptionId
    ).toBeNull();
  });
  it("turns a subscription into company billing state, on old and new API shapes", () => {
    process.env.STRIPE_PRICE_TEAM = "price_team";
    expect(
      billingFromSubscription({
        id: "sub_1",
        customer: { id: "cus_1" },
        status: "active",
        cancel_at_period_end: true,
        items: {
          data: [
            {
              quantity: 6,
              current_period_end: 1_800_000_000,
              price: { id: "price_team" },
            },
          ],
        },
      })
    ).toEqual({
      subscriptionStatus: "active",
      stripeSubscriptionId: "sub_1",
      stripeCustomerId: "cus_1",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(1_800_000_000_000),
      trialEndsAt: null,
      seats: 6,
      plan: "team",
    });
    const old = billingFromSubscription({
      id: "sub_2",
      customer: "cus_2",
      status: "past_due",
      current_period_end: 1_800_000_100,
      items: { data: [{ price: { id: "price_unknown" } }] },
    });
    expect(old.currentPeriodEnd).toEqual(new Date(1_800_000_100_000));
    expect(old.seats).toBe(1);
    expect(old.plan).toBeUndefined();
  });

  it("reads a portal cancellation that Stripe records as an end date", () => {
    // Seen from the customer portal in flexible billing mode: cancel_at is set, cancel_at_period_end stays false.
    const cancelling = billingFromSubscription({
      id: "sub_3",
      customer: "cus_3",
      status: "active",
      cancel_at_period_end: false,
      cancel_at: 1_798_339_973,
      items: {
        data: [
          {
            quantity: 3,
            current_period_end: 1_798_339_973,
            price: { id: "price_team" },
          },
        ],
      },
    });
    expect(cancelling.cancelAtPeriodEnd).toBe(true);
    expect(cancelling.currentPeriodEnd).toEqual(new Date(1_798_339_973_000));
    const renewed = billingFromSubscription({
      id: "sub_3",
      customer: "cus_3",
      status: "active",
      cancel_at_period_end: false,
      cancel_at: null,
      items: { data: [{ quantity: 3, current_period_end: 1_798_339_973 }] },
    });
    expect(renewed.cancelAtPeriodEnd).toBe(false);
  });
});
