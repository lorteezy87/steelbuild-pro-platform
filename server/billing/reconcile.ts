import { withControlLock } from "../control/lock";
import { controlEnabled, listServedCompanies } from "../control/store";
import { listSubscriptions, LIVE_SUBSCRIPTION, stripeEnabled } from "./stripe";
import { reportDuplicateSubscription } from "./webhook";

/**
 * Nightly billing reconciliation. Asks Stripe, for every company with a billing account, which
 * subscriptions are still charging. More than one means the company is paying twice; the operator
 * is alerted (Sentry and the log) to refund and cancel the extra one. Read-only: nothing in Stripe
 * or the registry is changed here.
 */
export type ReconcileCompany = {
  id: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
};

export async function reconcileSubscriptions(
  deps: {
    companies?: () => Promise<ReconcileCompany[]>;
    subscriptions?: typeof listSubscriptions;
    report?: typeof reportDuplicateSubscription;
  } = {}
) {
  const companies = await (deps.companies ?? listServedCompanies)();
  const subscriptions = deps.subscriptions ?? listSubscriptions;
  const report = deps.report ?? reportDuplicateSubscription;
  const duplicates: string[] = [];
  for (const company of companies) {
    if (!company.stripeCustomerId) continue;
    const { data } = await subscriptions(company.stripeCustomerId);
    const live = data.filter(sub => LIVE_SUBSCRIPTION.has(sub.status));
    if (live.length < 2) continue;
    const kept =
      live.find(sub => sub.id === company.stripeSubscriptionId) ?? live[0];
    for (const extra of live)
      if (extra.id !== kept.id) report(company.id, kept.id, extra.id);
    duplicates.push(company.id);
  }
  return { checked: companies.length, duplicates };
}

const DAY = 86_400_000;
let timer: NodeJS.Timeout | null = null;

/** Once a day (first run ten minutes after start), on one process only. */
export function startBillingReconcile() {
  if (timer || !stripeEnabled() || !controlEnabled()) return;
  const run = async () => {
    try {
      const attempt = await withControlLock("billing-reconcile", () =>
        reconcileSubscriptions()
      );
      if (attempt.held)
        console.log(
          JSON.stringify({
            event: "billing_reconcile",
            checked: attempt.value.checked,
            duplicates: attempt.value.duplicates.length,
          })
        );
    } catch (error) {
      console.warn(
        "[billing] reconcile failed:",
        error instanceof Error ? error.message : error
      );
    }
  };
  setTimeout(run, 10 * 60_000).unref();
  timer = setInterval(run, DAY);
  timer.unref();
}
