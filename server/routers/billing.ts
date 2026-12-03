import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  BILLING_INTERVALS,
  FIELD_SEATS_PER_SEAT,
  MODULES,
  MODULE_LABELS,
  PLAN_KEYS,
} from "../../shared/plans";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import {
  accessFor,
  currentAccount,
  hasModule,
  fieldSeatLimit,
  seatLimit,
  seatsInUse,
} from "../billing/entitlements";
import { planCatalog, planPrices } from "../billing/plans";
import {
  automaticTaxEnabled,
  createCheckoutSession,
  createCustomer,
  createPortalSession,
  expireCheckoutSession,
  listOpenCheckoutSessions,
  listSubscriptions,
  LIVE_SUBSCRIPTION,
  stripeEnabled,
  StripeError,
} from "../billing/stripe";
import { withControlLock } from "../control/lock";
import {
  controlEnabled,
  getCompanyAccount,
  listTermsAcceptances,
  updateCompanyBilling,
} from "../control/store";
import { requireTenant } from "../tenancy";
import { reloadTenants } from "../tenantRegistry";
import { primaryHost } from "../platform/primaryHost";

/** The page the browser is on, taken from the company's own registered hostname, never from a header. */
const billingUrl = (query: string) =>
  `https://${primaryHost(requireTenant().hosts)}/admin/billing${query}`;

const billingFailure = (error: unknown): never => {
  if (error instanceof TRPCError) throw error;
  throw new TRPCError({
    code: "BAD_GATEWAY",
    message:
      error instanceof StripeError
        ? `The billing provider refused the request: ${error.message}`
        : "The billing provider could not be reached. Try again.",
  });
};

export const billingRouter = router({
  /** Everyone signed in: enough to show why changes are turned off. No amounts, no identifiers. */
  access: protectedProcedure.query(() => {
    const account = currentAccount();
    if (!account) return { managed: false as const };
    return {
      managed: true as const,
      access: accessFor(account),
      plan: planCatalog()[account.plan].label,
      modules: MODULES.filter(m => hasModule(account, m)),
      trialEndsAt: account.plan === "trial" ? account.trialEndsAt : null,
    };
  }),

  status: adminProcedure.query(async () => {
    const cached = currentAccount();
    if (!cached) return { managed: false as const };
    // Administrators see the stored state, not the copy this replica last loaded.
    const account = (await getCompanyAccount(cached.id)) ?? cached;
    const catalog = planCatalog();
    const prices = planPrices();
    return {
      managed: true as const,
      billingAvailable: stripeEnabled(),
      access: accessFor(account),
      plan: account.plan,
      planLabel: catalog[account.plan].label,
      subscriptionStatus: account.subscriptionStatus,
      trialEndsAt: account.trialEndsAt,
      currentPeriodEnd: account.currentPeriodEnd,
      cancelAtPeriodEnd: account.cancelAtPeriodEnd,
      hasBillingAccount: !!account.stripeCustomerId,
      hasSubscription:
        !!account.stripeSubscriptionId &&
        !["canceled", "incomplete_expired"].includes(
          account.subscriptionStatus
        ),
      seats: { used: await seatsInUse(), limit: seatLimit(account) },
      fieldSeats: {
        used: await seatsInUse(undefined, undefined, "field"),
        limit: fieldSeatLimit(account),
        perSeat:
          catalog[account.plan].fieldSeats === "per_seat"
            ? FIELD_SEATS_PER_SEAT
            : null,
      },
      modules: MODULES.map(key => ({
        key,
        label: MODULE_LABELS[key],
        included: hasModule(account, key),
      })),
      assistantBudgetUsd: catalog[account.plan].assistantBudgetUsd,
      plans: PLAN_KEYS.filter(
        key => catalog[key].purchasable && prices[key]
      ).map(key => ({
        key,
        label: catalog[key].label,
        seats: catalog[key].seats,
        modules: catalog[key].modules.map(m => MODULE_LABELS[m]),
        assistantBudgetUsd: catalog[key].assistantBudgetUsd,
        minSeats: catalog[key].minSeats ?? 1,
        fieldSeats: catalog[key].fieldSeats,
        intervals: BILLING_INTERVALS.filter(i => prices[key]?.[i]),
      })),
      terms: await listTermsAcceptances(account.id),
    };
  }),

  /** Start a subscription. Returns the Stripe-hosted page to send the administrator to. */
  checkout: adminProcedure
    .input(
      z.object({
        plan: z.enum(PLAN_KEYS),
        seats: z.number().int().min(1).max(500).optional(),
        interval: z.enum(BILLING_INTERVALS).default("month"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const cached = currentAccount();
      if (!cached || !stripeEnabled())
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Billing is not set up on this server.",
        });
      const account = (await getCompanyAccount(cached.id)) ?? cached;
      const plan = planCatalog()[input.plan];
      const priceId = planPrices()[input.plan]?.[input.interval];
      if (!plan.purchasable || !priceId)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "That plan is not available for purchase.",
        });
      if (
        account.stripeSubscriptionId &&
        !["canceled", "incomplete_expired"].includes(account.subscriptionStatus)
      )
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "This company already has a subscription. Use Manage billing to change or cancel it.",
        });
      const minimum = plan.minSeats ?? 1;
      const quantity =
        plan.seats === "subscription" ? (input.seats ?? minimum) : 1;
      if (plan.seats === "subscription" && quantity < minimum)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `The ${plan.label} plan starts at ${minimum} seats.`,
        });
      // Never sell fewer seats than are already in use; the limit would lock people out on day one.
      const used = await seatsInUse();
      const needed = typeof plan.seats === "number" ? plan.seats : quantity;
      if (used > needed)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${used} people hold office seats today. Choose at least ${used} seats, deactivate people first, or move crew to Team Member or Timesheet Only access.`,
        });
      // The same for field sign-ins, which follow the office seats being bought.
      const fieldAllowed =
        plan.fieldSeats === "per_seat"
          ? needed * FIELD_SEATS_PER_SEAT
          : plan.fieldSeats;
      const fieldUsed = await seatsInUse(undefined, undefined, "field");
      if (fieldAllowed !== null && fieldUsed > fieldAllowed)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${fieldUsed} people hold field sign-ins today and this choice allows ${fieldAllowed}. Choose more seats, or deactivate people first.`,
        });
      try {
        let customerId = account.stripeCustomerId;
        if (!customerId) {
          customerId = (
            await createCustomer({
              companyId: account.id,
              name: account.name,
              email: account.billingEmail ?? ctx.user.email,
            })
          ).id;
          await updateCompanyBilling(account.id, {
            stripeCustomerId: customerId,
            billingEmail: account.billingEmail ?? ctx.user.email ?? null,
          });
          await reloadTenants().catch(() => undefined);
        }
        const stripeCustomer = customerId;
        // One checkout at a time across the server, so two clicks or two administrators cannot
        // each open a page and both pay. Stripe, not the stored ID (written later by the webhook),
        // is asked whether a subscription already exists.
        const start = async () => {
          const existing = await listSubscriptions(stripeCustomer);
          if (existing.data.some(sub => LIVE_SUBSCRIPTION.has(sub.status)))
            throw new TRPCError({
              code: "CONFLICT",
              message:
                "This company already has a subscription, or one is being set up. Use Manage billing to change or cancel it.",
            });
          // An earlier page left open (another tab, another administrator) is closed so only this one can be paid.
          const open = await listOpenCheckoutSessions(stripeCustomer);
          for (const page of open.data) await expireCheckoutSession(page.id);
          return createCheckoutSession({
            companyId: account.id,
            customerId: stripeCustomer,
            priceId,
            quantity,
            successUrl: billingUrl("?checkout=success"),
            cancelUrl: billingUrl("?checkout=cancelled"),
            automaticTax: automaticTaxEnabled(),
          });
        };
        const session = controlEnabled()
          ? await withControlLock("billing-checkout", start, {
              waitSeconds: 15,
            }).then(attempt => {
              if (!attempt.held)
                throw new TRPCError({
                  code: "CONFLICT",
                  message:
                    "Another checkout is starting. Try again in a few seconds.",
                });
              return attempt.value;
            })
          : await start();
        if (!session.url)
          throw new StripeError("No checkout page returned", 502);
        return { url: session.url };
      } catch (error) {
        return billingFailure(error);
      }
    }),

  /** Stripe's customer portal: change plan or seats, update the card, download invoices, cancel. */
  portal: adminProcedure.mutation(async () => {
    const cached = currentAccount();
    if (!cached || !stripeEnabled())
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Billing is not set up on this server.",
      });
    const account = (await getCompanyAccount(cached.id)) ?? cached;
    if (!account.stripeCustomerId)
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Choose a plan first; there is no billing account yet.",
      });
    try {
      const session = await createPortalSession({
        customerId: account.stripeCustomerId,
        returnUrl: billingUrl(""),
      });
      return { url: session.url };
    } catch (error) {
      return billingFailure(error);
    }
  }),
});
