import {
  DEFAULT_PLANS,
  MODULES,
  PLAN_KEYS,
  isPlanKey,
  type ModuleKey,
  type Plan,
  type BillingInterval,
  type PlanKey,
} from "../../shared/plans";

/**
 * The plan catalog in force: the defaults in shared/plans.ts with any PLAN_OVERRIDES applied.
 * PLAN_OVERRIDES is JSON such as {"pro":{"seats":2},"team":{"assistantBudgetUsd":75}}.
 * A malformed override stops the server at startup instead of silently selling the wrong thing.
 */
let cache: { raw: string; plans: Record<PlanKey, Plan> } | undefined;

export function planCatalog(
  env: NodeJS.ProcessEnv = process.env
): Record<PlanKey, Plan> {
  const raw = env.PLAN_OVERRIDES?.trim() ?? "";
  if (cache?.raw === raw) return cache.plans;
  const plans = structuredClone(DEFAULT_PLANS) as Record<PlanKey, Plan>;
  if (raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("PLAN_OVERRIDES is not valid JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("PLAN_OVERRIDES must be an object keyed by plan");
    for (const [key, change] of Object.entries(parsed)) {
      if (!isPlanKey(key))
        throw new Error(`PLAN_OVERRIDES names an unknown plan: ${key}`);
      if (!change || typeof change !== "object" || Array.isArray(change))
        throw new Error(`PLAN_OVERRIDES.${key} must be an object`);
      const c = change as Record<string, unknown>;
      for (const field of Object.keys(c))
        if (
          ![
            "label",
            "seats",
            "minSeats",
            "fieldSeats",
            "modules",
            "assistantBudgetUsd",
          ].includes(field)
        )
          throw new Error(`PLAN_OVERRIDES.${key}.${field} is not adjustable`);
      const plan = plans[key];
      if (c.label !== undefined) {
        if (typeof c.label !== "string" || !c.label.trim())
          throw new Error(`PLAN_OVERRIDES.${key}.label must be text`);
        plan.label = c.label.trim().slice(0, 40);
      }
      if (c.seats !== undefined) {
        const ok =
          c.seats === null ||
          c.seats === "subscription" ||
          (Number.isInteger(c.seats) && (c.seats as number) >= 1);
        if (!ok)
          throw new Error(
            `PLAN_OVERRIDES.${key}.seats must be a whole number, "subscription" or null`
          );
        plan.seats = c.seats as Plan["seats"];
      }
      if (c.minSeats !== undefined) {
        if (
          !Number.isInteger(c.minSeats) ||
          (c.minSeats as number) < 1 ||
          (c.minSeats as number) > 500
        )
          throw new Error(
            `PLAN_OVERRIDES.${key}.minSeats must be a whole number from 1 to 500`
          );
        plan.minSeats = c.minSeats as number;
      }
      if (c.fieldSeats !== undefined) {
        const ok =
          c.fieldSeats === null ||
          c.fieldSeats === "per_seat" ||
          (Number.isInteger(c.fieldSeats) && (c.fieldSeats as number) >= 0);
        if (!ok)
          throw new Error(
            `PLAN_OVERRIDES.${key}.fieldSeats must be a whole number, "per_seat" or null`
          );
        plan.fieldSeats = c.fieldSeats as Plan["fieldSeats"];
      }
      if (c.modules !== undefined) {
        if (
          !Array.isArray(c.modules) ||
          c.modules.some(m => !(MODULES as readonly string[]).includes(m))
        )
          throw new Error(
            `PLAN_OVERRIDES.${key}.modules must list only: ${MODULES.join(", ")}`
          );
        plan.modules = [...new Set(c.modules as ModuleKey[])];
      }
      if (c.assistantBudgetUsd !== undefined) {
        if (
          typeof c.assistantBudgetUsd !== "number" ||
          !Number.isFinite(c.assistantBudgetUsd) ||
          c.assistantBudgetUsd < 0
        )
          throw new Error(
            `PLAN_OVERRIDES.${key}.assistantBudgetUsd must be zero or more`
          );
        plan.assistantBudgetUsd = c.assistantBudgetUsd;
      }
    }
  }
  cache = { raw, plans };
  return plans;
}

/**
 * Stripe price IDs for each plan sold through checkout:
 *   STRIPE_PRICE_PRO, STRIPE_PRICE_TEAM, STRIPE_PRICE_ENTERPRISE            billed monthly
 *   STRIPE_PRICE_PRO_ANNUAL, STRIPE_PRICE_TEAM_ANNUAL, ..._ENTERPRISE_ANNUAL  billed yearly
 * A plan is offered for an interval only when that price ID is set.
 */
export type PlanPrices = Partial<Record<BillingInterval, string>>;

export function planPrices(
  env: NodeJS.ProcessEnv = process.env
): Partial<Record<PlanKey, PlanPrices>> {
  const prices: Partial<Record<PlanKey, PlanPrices>> = {};
  for (const key of PLAN_KEYS) {
    if (!planCatalog(env)[key].purchasable) continue;
    const month = env[`STRIPE_PRICE_${key.toUpperCase()}`]?.trim();
    const year = env[`STRIPE_PRICE_${key.toUpperCase()}_ANNUAL`]?.trim();
    if (month || year)
      prices[key] = { ...(month ? { month } : {}), ...(year ? { year } : {}) };
  }
  return prices;
}

/** The plan a Stripe price belongs to, whichever interval it bills on. */
export function planForPrice(
  priceId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): PlanKey | null {
  if (!priceId) return null;
  const match = Object.entries(planPrices(env)).find(([, ids]) =>
    Object.values(ids).includes(priceId)
  );
  return match ? (match[0] as PlanKey) : null;
}
