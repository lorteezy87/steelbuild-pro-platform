import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stripe over its REST API. A small client is used instead of the Stripe library so the only code
 * that touches billing is in this folder and every call can be exercised in tests with a stand-in
 * for fetch.
 *
 * Settings (all server-wide, never per company):
 *   STRIPE_SECRET_KEY       restricted or secret API key
 *   STRIPE_WEBHOOK_SECRET   signing secret of the webhook endpoint (whsec_...)
 *   STRIPE_PRICE_<PLAN>     price ID for each plan sold (see plans.ts)
 *   STRIPE_AUTOMATIC_TAX    "true" to have Stripe Tax work out and add sales tax at checkout. Needs
 *                           Stripe Tax switched on in the Stripe account, with a registration for
 *                           each place tax is collected. Off unless set.
 */
export type StripeConfig = { secretKey: string; webhookSecret: string | null };

export function stripeConfig(
  env: NodeJS.ProcessEnv = process.env
): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return null;
  return {
    secretKey,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
  };
}
export const stripeEnabled = () => stripeConfig() !== null;

const STRIPE_API = "https://api.stripe.com/v1";
/**
 * Where Stripe's API is. Always Stripe itself, with one exception for the end-to-end check of
 * signup and billing (scripts/e2e-signup-billing.mjs), which runs a stand-in on the same machine:
 * STRIPE_API_BASE is honoured only when the key is a test-mode key AND the address is this
 * machine's loopback. A live key, or any other address, is ignored, so this setting can never send
 * a real customer's billing anywhere but Stripe.
 */
export function stripeApiBase(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.STRIPE_API_BASE?.trim();
  if (!base) return STRIPE_API;
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!/^(sk|rk)_test_/.test(key)) return STRIPE_API;
  try {
    const url = new URL(base);
    if (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      !url.username &&
      !url.password
    )
      return base.replace(/\/+$/, "");
  } catch {
    /* not an address: ignored */
  }
  return STRIPE_API;
}
/** Whether checkout asks Stripe Tax to add sales tax. */
export const automaticTaxEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.STRIPE_AUTOMATIC_TAX?.trim().toLowerCase() === "true";

export class StripeError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string
  ) {
    super(message);
  }
}

type Params = { [key: string]: string | number | boolean | Params | undefined };

/** Stripe's form encoding: nested objects become key[child]=value. */
export function encodeForm(params: Params, prefix = ""): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === "object") {
      const nested = encodeForm(value, name);
      if (nested) parts.push(nested);
    } else
      parts.push(
        `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`
      );
  }
  return parts.join("&");
}

let fetchImpl: typeof fetch = (...args) => fetch(...args);
/** Tests only. */
export function setStripeFetch(replacement?: typeof fetch) {
  fetchImpl = replacement ?? ((...args) => fetch(...args));
}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  params?: Params,
  idempotencyKey?: string
): Promise<T> {
  const config = stripeConfig();
  if (!config) throw new StripeError("Billing is not configured", 503);
  const body = params ? encodeForm(params) : "";
  const response = await fetchImpl(
    `${stripeApiBase()}${path}${method === "GET" && body ? `?${body}` : ""}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${config.secretKey}`,
        ...(method === "POST"
          ? { "Content-Type": "application/x-www-form-urlencoded" }
          : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: method === "POST" ? body : undefined,
      signal: AbortSignal.timeout(20_000),
    }
  );
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: { message?: string; code?: string } })
    | null;
  if (!response.ok || !payload)
    throw new StripeError(
      // Stripe's messages are written for the account owner and carry no secrets.
      payload?.error?.message ?? "The billing provider did not respond",
      response.status,
      payload?.error?.code
    );
  return payload;
}

export type StripeSubscription = {
  id: string;
  customer: string | { id: string };
  status: string;
  cancel_at_period_end?: boolean;
  /**
   * When the subscription is set to end. Newer Stripe billing modes record a customer's
   * "cancel at the end of the period" here and leave cancel_at_period_end false.
   */
  cancel_at?: number | null;
  /** Older API versions put the period on the subscription; newer ones on each item. */
  current_period_end?: number | null;
  trial_end?: number | null;
  metadata?: Record<string, string>;
  items?: {
    data: {
      quantity?: number;
      current_period_end?: number | null;
      price?: { id: string };
    }[];
  };
};

export const createCustomer = (input: {
  companyId: string;
  name: string;
  email?: string | null;
}) =>
  call<{ id: string }>(
    "POST",
    "/customers",
    {
      name: input.name,
      email: input.email ?? undefined,
      metadata: { companyId: input.companyId },
    },
    // One Stripe customer per company even if two administrators click at once.
    `customer:${input.companyId}`
  );

export const createCheckoutSession = (input: {
  companyId: string;
  customerId: string;
  priceId: string;
  quantity: number;
  successUrl: string;
  cancelUrl: string;
  /** Have Stripe Tax add sales tax from the billing address typed at checkout. */
  automaticTax?: boolean;
}) =>
  call<{ id: string; url: string | null }>("POST", "/checkout/sessions", {
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.companyId,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    line_items: { "0": { price: input.priceId, quantity: input.quantity } },
    subscription_data: { metadata: { companyId: input.companyId } },
    allow_promotion_codes: true,
    // Tax follows where the customer is, so the address is always asked for and saved on the
    // customer: renewals and plan changes are then taxed from the same address.
    ...(input.automaticTax
      ? {
          automatic_tax: { enabled: true },
          billing_address_collection: "required",
          customer_update: { address: "auto", name: "auto" },
        }
      : {}),
  });

/** Every subscription the customer has, any state. Used to refuse a second one before checkout. */
export const listSubscriptions = (customerId: string) =>
  call<{ data: StripeSubscription[] }>("GET", "/subscriptions", {
    customer: customerId,
    status: "all",
    limit: 100,
  });

/** Checkout pages started for the customer and not yet paid or expired. */
export const listOpenCheckoutSessions = (customerId: string) =>
  call<{ data: { id: string }[] }>("GET", "/checkout/sessions", {
    customer: customerId,
    status: "open",
    limit: 100,
  });

/** Closes a checkout page so it can no longer be paid. */
export const expireCheckoutSession = (id: string) =>
  call<{ id: string }>(
    "POST",
    `/checkout/sessions/${encodeURIComponent(id)}/expire`
  );

/** Subscription states that still bill, or may yet bill, the customer. */
export const LIVE_SUBSCRIPTION = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "incomplete",
  "paused",
]);

export const createPortalSession = (input: {
  customerId: string;
  returnUrl: string;
}) =>
  call<{ url: string }>("POST", "/billing_portal/sessions", {
    customer: input.customerId,
    return_url: input.returnUrl,
  });

export const retrieveSubscription = (id: string) =>
  call<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(id)}`);

export type StripePrice = {
  id: string;
  active: boolean;
  livemode: boolean;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number } | null;
};
/** Read-only. Used by the operator's billing check, never on a request. */
export const retrievePrice = (id: string) =>
  call<StripePrice>("GET", `/prices/${encodeURIComponent(id)}`);
/** Stripe Tax as set up in the account. Read-only, operator's check only. */
export const retrieveTaxSettings = () =>
  call<{
    status: string;
    status_details?: { pending?: { missing_fields?: string[] } };
  }>("GET", "/tax/settings");
export const listTaxRegistrations = () =>
  call<{
    data: {
      country: string;
      status: string;
      country_options?: { us?: { state?: string } };
    }[];
  }>("GET", "/tax/registrations", { status: "active", limit: 100 });
export const retrieveCustomer = (id: string) =>
  call<{ id: string; deleted?: boolean; livemode?: boolean }>(
    "GET",
    `/customers/${encodeURIComponent(id)}`
  );

export type StripeEvent = {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

/**
 * Verifies the Stripe-Signature header against the exact bytes received and returns the event.
 * Rejects anything older than five minutes so a captured request cannot be replayed later.
 */
export function verifyWebhook(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
  nowMs = Date.now(),
  toleranceSeconds = 300
): StripeEvent {
  const fields = (signatureHeader ?? "").split(",").map(part => part.trim());
  const timestamp = fields.find(f => f.startsWith("t="))?.slice(2);
  const signatures = fields
    .filter(f => f.startsWith("v1="))
    .map(f => f.slice(3));
  if (!timestamp || !/^\d+$/.test(timestamp) || !signatures.length)
    throw new StripeError("Missing webhook signature", 400);
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > toleranceSeconds)
    throw new StripeError(
      "Webhook timestamp is outside the allowed window",
      400
    );
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  const valid = signatures.some(candidate => {
    if (!/^[0-9a-f]{64}$/i.test(candidate)) return false;
    return timingSafeEqual(Buffer.from(candidate, "hex"), expected);
  });
  if (!valid) throw new StripeError("Webhook signature does not match", 400);
  let event: StripeEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as StripeEvent;
  } catch {
    throw new StripeError("Webhook body is not JSON", 400);
  }
  if (
    typeof event?.id !== "string" ||
    typeof event?.type !== "string" ||
    !event.data ||
    typeof event.data.object !== "object"
  )
    throw new StripeError("Webhook body is not an event", 400);
  return event;
}
