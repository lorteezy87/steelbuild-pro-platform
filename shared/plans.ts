/**
 * Plan catalog: what each plan includes. Prices live in Stripe; this file only says what a plan
 * unlocks. The packaging below is a starting point, not a pricing decision. Change it here, or
 * override it per deployment with PLAN_OVERRIDES (see docs/BILLING.md), without touching other code.
 */
export const MODULES = [
  "financials",
  "model",
  "assistant",
  "integrations",
] as const;
export type ModuleKey = (typeof MODULES)[number];

export const MODULE_LABELS: Record<ModuleKey, string> = {
  financials: "Financials, schedule of values and pay applications",
  model: "3D model workspace",
  assistant: "Assistant",
  integrations: "API, webhooks and integrations",
};

export type Plan = {
  label: string;
  /** Sign-in seats. A number is a fixed allowance; "subscription" means the quantity bought; null is unlimited. */
  seats: number | "subscription" | null;
  modules: readonly ModuleKey[];
  /** Monthly assistant spend stop for the whole company, in USD. 0 turns the assistant off. */
  assistantBudgetUsd: number;
  /** Sold through checkout. Trial and internal are not. */
  purchasable: boolean;
  /** Fewest seats that can be bought, for plans priced per seat. */
  minSeats?: number;
};

export const BILLING_INTERVALS = ["month", "year"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

export const PLAN_KEYS = [
  "internal",
  "trial",
  "pro",
  "team",
  "enterprise",
] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

export const DEFAULT_PLANS: Record<PlanKey, Plan> = {
  /** Operator-owned companies (for example the first company on a server). Never billed, never limited. */
  internal: {
    label: "Internal",
    seats: null,
    modules: MODULES,
    assistantBudgetUsd: 50,
    purchasable: false,
  },
  trial: {
    label: "Trial",
    seats: 5,
    modules: MODULES,
    assistantBudgetUsd: 5,
    purchasable: false,
  },
  /** One project manager. */
  pro: {
    label: "Pro",
    seats: 1,
    modules: ["financials", "assistant"],
    assistantBudgetUsd: 10,
    purchasable: true,
  },
  team: {
    label: "Team",
    seats: "subscription",
    minSeats: 3,
    modules: ["financials", "model", "assistant"],
    assistantBudgetUsd: 50,
    purchasable: true,
  },
  enterprise: {
    label: "Enterprise",
    seats: "subscription",
    minSeats: 10,
    modules: MODULES,
    assistantBudgetUsd: 200,
    purchasable: true,
  },
};

export const isPlanKey = (value: unknown): value is PlanKey =>
  typeof value === "string" && (PLAN_KEYS as readonly string[]).includes(value);

/** tRPC router name (the part before the first dot) to the module that must be on the plan. */
export const ROUTER_MODULES: Record<string, ModuleKey> = {
  financials: "financials",
  sov: "financials",
  model: "model",
  modelImports: "model",
  assistant: "assistant",
  integration: "integrations",
};
