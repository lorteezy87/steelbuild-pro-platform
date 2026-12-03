import type { Express, Request, Response } from "express";
import express from "express";
import {
  claimBillingEvent,
  findCompanyByStripe,
  finishBillingEvent,
  getCompanyAccount,
  updateCompanyBilling,
  type BillingChange,
} from "../control/store";
import { reloadTenants } from "../tenantRegistry";
import { planForPrice } from "./plans";
import { reportError } from "../_core/monitoring";
import {
  LIVE_SUBSCRIPTION,
  retrieveSubscription,
  stripeConfig,
  StripeError,
  verifyWebhook,
  type StripeEvent,
  type StripeSubscription,
} from "./stripe";

/**
 * Stripe webhook: POST /api/billing/stripe/webhook on the platform host.
 *
 * Idempotent in two ways. Each event ID is recorded once, so a redelivery is acknowledged without
 * work. And an event is never trusted for the subscription's state: the handler asks Stripe for the
 * subscription as it is now and stores that, so events arriving late or out of order still leave
 * the company in the right state.
 */
const HANDLED = new Set([
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.trial_will_end",
  "invoice.paid",
  "invoice.payment_failed",
]);

const text = (value: unknown) =>
  typeof value === "string" && value ? value : null;
const idOf = (value: unknown) =>
  text(value) ?? text((value as { id?: unknown } | null)?.id);

/** Where each event type carries the subscription and the customer. */
export function eventReferences(event: StripeEvent) {
  const object = event.data.object;
  let subscriptionId: string | null = null;
  if (event.type.startsWith("customer.subscription."))
    subscriptionId = text(object.id);
  else if (event.type === "checkout.session.completed")
    subscriptionId = idOf(object.subscription);
  else if (event.type.startsWith("invoice.")) {
    const parent = object.parent as
      | { subscription_details?: { subscription?: unknown } }
      | undefined;
    subscriptionId =
      idOf(object.subscription) ??
      idOf(parent?.subscription_details?.subscription);
  }
  return {
    subscriptionId,
    customerId: idOf(object.customer),
    companyId:
      text(object.client_reference_id) ??
      text((object.metadata as Record<string, unknown> | undefined)?.companyId),
  };
}

const date = (seconds: number | null | undefined) =>
  typeof seconds === "number" && seconds > 0 ? new Date(seconds * 1000) : null;

/** The company fields a Stripe subscription determines. */
export function billingFromSubscription(
  subscription: StripeSubscription
): BillingChange {
  const item = subscription.items?.data[0];
  const change: BillingChange = {
    subscriptionStatus: subscription.status,
    stripeSubscriptionId: subscription.id,
    stripeCustomerId: idOf(subscription.customer),
    // Either field means "this subscription will not renew"; the date shown is when it ends.
    cancelAtPeriodEnd:
      !!subscription.cancel_at_period_end || subscription.cancel_at != null,
    currentPeriodEnd: date(
      subscription.cancel_at ??
        item?.current_period_end ??
        subscription.current_period_end
    ),
    trialEndsAt: date(subscription.trial_end),
    seats: Math.max(1, item?.quantity ?? 1),
  };
  const plan = planForPrice(item?.price?.id);
  // An unrecognized price keeps the plan already on file; the status still updates.
  if (plan) change.plan = plan;
  return change;
}

const ENDED = new Set(["canceled", "incomplete_expired"]);

export async function applyStripeEvent(event: StripeEvent): Promise<{
  outcome: "applied" | "ignored" | "duplicate";
  companyId: string | null;
}> {
  if (!HANDLED.has(event.type)) return { outcome: "ignored", companyId: null };
  const refs = eventReferences(event);
  if (!refs.subscriptionId) return { outcome: "ignored", companyId: null };
  const subscription = await retrieveSubscription(refs.subscriptionId);
  const customerId = idOf(subscription.customer);
  const company =
    (await findCompanyByStripe({
      subscriptionId: subscription.id,
      customerId,
    })) ??
    (await getCompanyAccount(
      subscription.metadata?.companyId ?? refs.companyId ?? ""
    ));
  if (!company) return { outcome: "ignored", companyId: null };
  // A company that replaced an ended subscription must not be pulled back by the old one's events.
  if (
    company.stripeSubscriptionId &&
    company.stripeSubscriptionId !== subscription.id &&
    ENDED.has(subscription.status)
  )
    return { outcome: "ignored", companyId: company.id };
  // A second subscription for a company that already has a live one (two checkouts paid before
  // the first webhook arrived) must not silently replace it: the first would keep charging with
  // nothing in the app pointing at it. Keep the stored one and raise an alert for the operator
  // to refund and cancel the extra one.
  if (
    company.stripeSubscriptionId &&
    company.stripeSubscriptionId !== subscription.id &&
    !ENDED.has(company.subscriptionStatus) &&
    LIVE_SUBSCRIPTION.has(subscription.status)
  ) {
    const kept = await retrieveSubscription(company.stripeSubscriptionId).catch(
      () => null
    );
    if (kept && LIVE_SUBSCRIPTION.has(kept.status)) {
      reportDuplicateSubscription(company.id, kept.id, subscription.id);
      return { outcome: "duplicate", companyId: company.id };
    }
  }
  const change = billingFromSubscription(subscription);
  if (!change.plan)
    console.warn(
      JSON.stringify({
        event: "billing_price_unmapped",
        tenantId: company.id,
        hint: "Set STRIPE_PRICE_<PLAN> for every price sold",
      })
    );
  await updateCompanyBilling(company.id, change);
  await reloadTenants().catch(() => undefined);
  return { outcome: "applied", companyId: company.id };
}

/** Operator alert: a company is paying for two subscriptions. Carries IDs only, no amounts or card data. */
export function reportDuplicateSubscription(
  companyId: string,
  keptId: string,
  extraId: string
) {
  console.error(
    JSON.stringify({
      event: "billing_duplicate_subscription",
      tenantId: companyId,
      kept: keptId,
      extra: extraId,
      action: "Refund and cancel the extra subscription in Stripe",
    })
  );
  reportError(
    new Error(
      `Duplicate Stripe subscription for ${companyId}: kept ${keptId}, extra ${extraId}`
    ),
    { kind: "background", route: "billing.webhook", company: companyId }
  );
}

export async function handleStripeWebhook(req: Request, res: Response) {
  const config = stripeConfig();
  if (!config?.webhookSecret) {
    res.status(503).json({ error: "Billing webhooks are not configured" });
    return;
  }
  let event: StripeEvent;
  try {
    if (!Buffer.isBuffer(req.body)) throw new StripeError("Missing body", 400);
    event = verifyWebhook(
      req.body,
      req.header("stripe-signature"),
      config.webhookSecret
    );
  } catch (error) {
    res.status(400).json({
      error: error instanceof StripeError ? error.message : "Invalid webhook",
    });
    return;
  }
  const claim = await claimBillingEvent(event.id, event.type);
  if (claim === "done") {
    res.json({ received: true, duplicate: true });
    return;
  }
  try {
    const { outcome, companyId } = await applyStripeEvent(event);
    await finishBillingEvent(event.id, { companyId });
    console.log(
      JSON.stringify({
        event: "billing_event",
        type: event.type,
        outcome,
        tenantId: companyId,
      })
    );
    res.json({ received: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "failed";
    await finishBillingEvent(event.id, { error: reason }).catch(
      () => undefined
    );
    console.warn(
      JSON.stringify({
        event: "billing_event_failed",
        type: event.type,
        reason,
      })
    );
    // A 5xx asks Stripe to deliver again later.
    res.status(500).json({ error: "Event could not be applied" });
  }
}

export function registerStripeWebhook(app: Express) {
  app.post(
    "/api/billing/stripe/webhook",
    // The signature covers the exact bytes, so this route must see them before any JSON parser.
    express.raw({ type: "*/*", limit: "1mb" }),
    handleStripeWebhook
  );
}
