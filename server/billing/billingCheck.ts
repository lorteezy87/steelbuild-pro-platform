import type { PlanKey } from "../../shared/plans";
import type { BillingInterval } from "../../shared/plans";
import type { StripePrice } from "./stripe";

/**
 * The operator's check before and after switching Stripe from test to live. Read-only: it asks
 * Stripe about each configured price and each stored customer, and compares the prices with the
 * ones printed on the front page. It never prints a key.
 */
export type KeyMode = "live" | "test" | "unknown" | "unset";
/** The mode a Stripe key belongs to, from its prefix alone (sk_live_, rk_test_, ...). */
export function keyMode(key: string | undefined | null): KeyMode {
  const value = key?.trim();
  if (!value) return "unset";
  if (/^(sk|rk)_live_/.test(value)) return "live";
  if (/^(sk|rk)_test_/.test(value)) return "test";
  return "unknown";
}
/** Restricted keys start rk_; a full secret key (sk_) can do far more than billing needs. */
export const keyIsRestricted = (key: string | undefined | null) =>
  /^rk_/.test(key?.trim() ?? "");

export type CheckLine = { level: "ok" | "problem" | "note"; text: string };
export type BillingCheckInput = {
  key: string | undefined | null;
  webhookSecretSet: boolean;
  /** Price IDs from STRIPE_PRICE_<PLAN>[_ANNUAL]. */
  configured: Partial<
    Record<PlanKey, Partial<Record<BillingInterval, string>>>
  >;
  /** Dollars shown on the front page. */
  listed: Partial<Record<PlanKey, Record<BillingInterval, number>>>;
  /** Plans a company can buy. Each should have at least a monthly price. */
  purchasable: PlanKey[];
  companies: {
    id: string;
    plan: string;
    subscriptionStatus: string;
    stripeCustomerId: string | null;
  }[];
  /** STRIPE_AUTOMATIC_TAX: whether checkout asks Stripe Tax to add sales tax. */
  automaticTax: boolean;
  /** Stripe Tax as set up in the account: its status and where it is registered to collect. */
  tax: () => Promise<{
    status: string;
    missing: string[];
    registered: string[];
  }>;
  price: (id: string) => Promise<StripePrice>;
  customer: (id: string) => Promise<{ id: string; deleted?: boolean }>;
};

const reason = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function billingCheck(input: BillingCheckInput): Promise<{
  mode: KeyMode;
  lines: CheckLine[];
  problems: number;
}> {
  const lines: CheckLine[] = [];
  const ok = (text: string) => lines.push({ level: "ok", text });
  const problem = (text: string) => lines.push({ level: "problem", text });
  const note = (text: string) => lines.push({ level: "note", text });
  const mode = keyMode(input.key);

  if (mode === "unset") {
    problem("STRIPE_SECRET_KEY is not set: billing is off.");
    return { mode, lines, problems: 1 };
  }
  if (mode === "unknown")
    problem("STRIPE_SECRET_KEY does not look like a Stripe key.");
  else ok(`Stripe key is a ${mode} mode key.`);
  if (mode === "live" && !keyIsRestricted(input.key))
    problem(
      "The live key is a full secret key (sk_live_). Use a restricted key (rk_live_) limited to what billing needs."
    );
  else if (!keyIsRestricted(input.key))
    note("The key is a full secret key. A restricted key (rk_) is safer.");
  if (input.webhookSecretSet) ok("STRIPE_WEBHOOK_SECRET is set.");
  else
    problem(
      "STRIPE_WEBHOOK_SECRET is not set: payments would never reach the app."
    );

  for (const plan of input.purchasable) {
    const ids = input.configured[plan] ?? {};
    if (!ids.month && !ids.year) {
      problem(`${plan}: no price is set, so it cannot be bought.`);
      continue;
    }
    for (const interval of ["month", "year"] as const) {
      const id = ids[interval];
      const label = `${plan} per ${interval}`;
      if (!id) {
        note(`${label}: not offered (no price ID set).`);
        continue;
      }
      let price: StripePrice;
      try {
        price = await input.price(id);
      } catch (error) {
        problem(
          `${label}: Stripe does not have price ${id} for this key (${reason(error)}). A test price ID with a live key, or the other way round, does this.`
        );
        continue;
      }
      const want = mode === "live";
      if (mode !== "unknown" && price.livemode !== want) {
        problem(`${label}: price ${id} belongs to the other Stripe mode.`);
        continue;
      }
      if (!price.active)
        problem(`${label}: price ${id} is archived in Stripe.`);
      if (
        price.recurring?.interval !== interval ||
        price.recurring.interval_count !== 1
      )
        problem(
          `${label}: price ${id} bills every ${price.recurring?.interval_count ?? "?"} ${price.recurring?.interval ?? "(one time)"}, not every ${interval}.`
        );
      const dollars = (price.unit_amount ?? 0) / 100;
      const shown = input.listed[plan]?.[interval];
      if (price.currency !== "usd")
        problem(`${label}: charged in ${price.currency}, not US dollars.`);
      else if (shown === undefined)
        note(
          `${label}: Stripe charges $${dollars}; the front page shows none.`
        );
      else if (shown !== dollars)
        problem(
          `${label}: Stripe charges $${dollars} but the front page says $${shown}.`
        );
      else ok(`${label}: $${dollars}, same as the front page.`);
    }
  }

  let tax: Awaited<ReturnType<BillingCheckInput["tax"]>> | null = null;
  try {
    tax = await input.tax();
  } catch (error) {
    (input.automaticTax ? problem : note)(
      `Stripe Tax could not be read with this key (${reason(error)}). Give the key read access to Tax to have it checked.`
    );
  }
  if (!input.automaticTax)
    note(
      "Sales tax is not added at checkout (STRIPE_AUTOMATIC_TAX is not true)." +
        (tax?.registered.length
          ? ` Stripe is registered to collect in ${tax.registered.join(", ")} but nothing asks it to.`
          : "")
    );
  else if (tax) {
    if (tax.status !== "active")
      problem(
        `Checkout asks for sales tax but Stripe Tax is not active${tax.missing.length ? ` (missing: ${tax.missing.join(", ")})` : ""}. Checkout will fail until it is.`
      );
    else if (!tax.registered.length)
      problem(
        "Checkout asks for sales tax but Stripe has no tax registration, so no tax is collected anywhere."
      );
    else
      ok(
        `Sales tax is added at checkout for customers in ${tax.registered.join(", ")}.`
      );
  }

  for (const c of input.companies) {
    if (!c.stripeCustomerId) continue;
    try {
      const found = await input.customer(c.stripeCustomerId);
      if (found.deleted)
        problem(
          `${c.id}: its Stripe customer was deleted. Run billing-unlink ${c.id}.`
        );
      else
        ok(
          `${c.id}: Stripe customer found (${c.plan}, ${c.subscriptionStatus}).`
        );
    } catch (error) {
      problem(
        `${c.id}: its stored Stripe customer does not exist for this key (${reason(error)}). It was made in the other mode: checkout and Manage billing will fail for this company until you run billing-unlink ${c.id}.`
      );
    }
  }
  return {
    mode,
    lines,
    problems: lines.filter(l => l.level === "problem").length,
  };
}
