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
  /**
   * Field sign-ins (see seatKindOf), which are not billed. A number is a fixed allowance;
   * "per_seat" allows FIELD_SEATS_PER_SEAT for each office seat; null is unlimited.
   */
  fieldSeats: number | "per_seat" | null;
};

/** Field sign-ins allowed for each office seat on plans whose fieldSeats is "per_seat". */
export const FIELD_SEATS_PER_SEAT = 10;

/**
 * Access types that sign in without using a paid seat: crew leads and crew who file daily reports,
 * deliveries, progress and their own hours. They cannot see money, approve, or edit the schedule
 * (ACCESS_TYPE_CAPS in shared/domain.ts), which is what keeps a field seat from standing in for an
 * office one.
 */
export const FIELD_ACCESS_TYPES = ["team_member", "timesheet"] as const;

export type SeatKind = "office" | "field";

/**
 * Which allowance a person counts against, or null when they cannot sign in at all.
 * An administrator is always an office seat: administrators bypass the access-type caps.
 */
export function seatKindOf(person: {
  isActive: boolean;
  accessType: string;
  role: string;
}): SeatKind | null {
  if (!person.isActive || person.accessType === "passive") return null;
  if (person.role === "admin") return "office";
  return (FIELD_ACCESS_TYPES as readonly string[]).includes(person.accessType)
    ? "field"
    : "office";
}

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
    fieldSeats: null,
  },
  trial: {
    label: "Trial",
    seats: 5,
    modules: MODULES,
    assistantBudgetUsd: 5,
    purchasable: false,
    fieldSeats: FIELD_SEATS_PER_SEAT,
  },
  /** One project manager. */
  pro: {
    label: "Pro",
    seats: 1,
    modules: ["financials", "assistant"],
    assistantBudgetUsd: 10,
    purchasable: true,
    fieldSeats: "per_seat",
  },
  team: {
    label: "Team",
    seats: "subscription",
    minSeats: 3,
    modules: ["financials", "model", "assistant"],
    assistantBudgetUsd: 50,
    purchasable: true,
    fieldSeats: "per_seat",
  },
  enterprise: {
    label: "Enterprise",
    seats: "subscription",
    minSeats: 10,
    modules: MODULES,
    assistantBudgetUsd: 200,
    purchasable: true,
    fieldSeats: "per_seat",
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
  procore: "integrations",
  connect: "integrations",
  microsoft: "integrations",
  google: "integrations",
};
