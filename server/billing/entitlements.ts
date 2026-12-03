import { TRPCError } from "@trpc/server";
import { and, eq, inArray, ne, notInArray, or, sql } from "drizzle-orm";
import {
  FIELD_ACCESS_TYPES,
  FIELD_SEATS_PER_SEAT,
  MODULE_LABELS,
  ROUTER_MODULES,
  seatKindOf,
  type ModuleKey,
  type SeatKind,
} from "../../shared/plans";
import { users } from "../../drizzle/schema";
import type { CompanyAccount } from "../control/store";
import { db } from "../db";
import { currentTenant, sharedHosting } from "../tenancy";
import { companyAccount, controlPlane } from "../tenantRegistry";
import { planCatalog } from "./plans";

/**
 * What a company may do, decided on the server from its plan and subscription state.
 *
 *   full       everything on the plan
 *   read_only  the subscription lapsed or the trial ended: people can still sign in, read and
 *              export their data, and reach billing, but cannot change anything
 *   blocked    the operator suspended the company: only billing and sign-out respond
 *
 * A server without a control database (single company, or the registry file) has no plans, so
 * everything is allowed there.
 */
export type Access = "full" | "read_only" | "blocked";

/** Stripe keeps charging while a subscription is past due, so access continues until Stripe gives up. */
const PAID = new Set(["active", "trialing", "past_due"]);

export function accessFor(account: CompanyAccount, now = new Date()): Access {
  if (account.status !== "active") return "blocked";
  if (account.plan === "internal") return "full";
  if (account.plan === "trial")
    return account.trialEndsAt && account.trialEndsAt > now
      ? "full"
      : "read_only";
  return PAID.has(account.subscriptionStatus) ? "full" : "read_only";
}

export function seatLimit(account: CompanyAccount): number | null {
  const seats = planCatalog()[account.plan].seats;
  if (seats === null) return null;
  return seats === "subscription" ? Math.max(1, account.seats) : seats;
}

/** Field sign-ins the company may have (unbilled; see seatKindOf in shared/plans.ts), or null for no limit. */
export function fieldSeatLimit(account: CompanyAccount): number | null {
  const allowance = planCatalog()[account.plan].fieldSeats;
  if (allowance === null) return null;
  if (allowance !== "per_seat") return allowance;
  const office = seatLimit(account);
  return office === null ? null : office * FIELD_SEATS_PER_SEAT;
}

export const hasModule = (account: CompanyAccount, module: ModuleKey) =>
  planCatalog()[account.plan].modules.includes(module);

/** The signed-in company's account, or null where plans do not apply. */
export function currentAccount(): CompanyAccount | null {
  if (!sharedHosting() || !controlPlane()) return null;
  const tenant = currentTenant();
  if (!tenant) return null;
  const account = companyAccount(tenant.id);
  // A company the registry serves always has an account; if it is missing, fail closed.
  if (!account)
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This company's account could not be confirmed. Try again shortly.",
    });
  return account;
}

/** Calls that must keep working so a lapsed or suspended company can fix its billing or leave. */
const ALWAYS = ["billing.", "auth."];
/** Per-person display settings; saving them changes no company data. */
const PERSONAL = ["prefs."];

const LAPSED =
  "This company's subscription is not active, so changes are turned off. An administrator can restore access under Administration → Billing.";

export function assertAllowed(
  account: CompanyAccount | null,
  call: { path: string; type: "query" | "mutation" | "subscription" },
  now = new Date()
) {
  if (!account) return;
  if (ALWAYS.some(prefix => call.path.startsWith(prefix))) return;
  const access = accessFor(account, now);
  if (access === "blocked")
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "This company's account is suspended. Contact support to restore access.",
    });
  if (
    access === "read_only" &&
    call.type !== "query" &&
    !PERSONAL.some(prefix => call.path.startsWith(prefix))
  )
    throw new TRPCError({ code: "FORBIDDEN", message: LAPSED });
  const module = ROUTER_MODULES[call.path.split(".")[0]];
  if (module && !hasModule(account, module))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${MODULE_LABELS[module]} is not included in the ${planCatalog()[account.plan].label} plan.`,
    });
}

/** REST and file routes: same rule as tRPC, expressed for an HTTP method. */
export function httpAccessError(
  request: { method: string; module?: ModuleKey },
  account?: CompanyAccount | null,
  now = new Date()
): { status: number; error: string } | null {
  try {
    assertAllowed(
      account === undefined ? currentAccount() : account,
      {
        path: request.module
          ? `${Object.keys(ROUTER_MODULES).find(k => ROUTER_MODULES[k] === request.module)}.http`
          : "http.request",
        type: ["GET", "HEAD", "OPTIONS"].includes(request.method)
          ? "query"
          : "mutation",
      },
      now
    );
    return null;
  } catch (error) {
    return {
      status: 403,
      error: error instanceof Error ? error.message : "Not allowed",
    };
  }
}

type Reader = Pick<Awaited<ReturnType<typeof db>>, "select">;

const FIELD = [...FIELD_ACCESS_TYPES] as string[];
/** Mirrors seatKindOf: an administrator is an office seat whatever the access type says. */
const kindFilter = (kind: SeatKind) =>
  kind === "field"
    ? and(ne(users.role, "admin"), inArray(users.accessType, FIELD))
    : or(eq(users.role, "admin"), notInArray(users.accessType, FIELD));

/**
 * People who can sign in, by allowance. Office seats are the billed ones. Crew members kept only
 * for time and cost records (passive) use neither.
 */
export async function seatsInUse(
  reader?: Reader,
  excludeUserId?: number,
  kind: SeatKind = "office"
) {
  const d = reader ?? (await db());
  const [row] = await d
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(
      and(
        eq(users.isActive, true),
        ne(users.accessType, "passive"),
        kindFilter(kind),
        excludeUserId === undefined ? undefined : ne(users.id, excludeUserId)
      )
    );
  return Number(row?.n ?? 0);
}

/**
 * Call inside the transaction that is about to give one more person the ability to sign in, or to
 * move a person from one allowance to the other. `excludeUserId` is the person being changed, so
 * re-saving an existing seat holder never fails.
 */
export async function assertSeatAvailable(
  reader?: Reader,
  excludeUserId?: number,
  kind: SeatKind = "office"
) {
  const account = currentAccount();
  if (!account) return;
  const limit = kind === "field" ? fieldSeatLimit(account) : seatLimit(account);
  if (limit === null) return;
  const used = await seatsInUse(reader, excludeUserId, kind);
  if (used < limit) return;
  const plan = planCatalog()[account.plan].label;
  throw new TRPCError({
    code: "FORBIDDEN",
    message:
      kind === "field"
        ? `All ${limit} field sign-in${limit === 1 ? "" : "s"} on the ${plan} plan are in use. Add an office seat under Administration → Billing, or deactivate someone first.`
        : `All ${limit} sign-in seat${limit === 1 ? "" : "s"} on the ${plan} plan are in use. Add seats under Administration → Billing, deactivate someone first, or give this person Team Member or Timesheet Only access, which does not use a paid seat.`,
  });
}

const SEAT_CACHE_MS = 30_000;
const seatHolders = new Map<string, { at: number; allowed: Set<number> }>();
/** Test hook and after-change hook: forget cached seat holders. */
export function forgetSeatHolders() {
  seatHolders.clear();
}

/**
 * The people of one allowance who keep their seat when a company has more seat holders than its
 * plan pays for (after a downgrade or a seat reduction in the billing portal). Administrators come
 * first, then everyone else in the order they were added, up to the limit.
 */
async function allowedSeatHolders(
  tenantId: string,
  kind: SeatKind,
  limit: number,
  reader?: Reader
): Promise<Set<number>> {
  const key = `${tenantId}:${kind}:${limit}`;
  const cached = seatHolders.get(key);
  if (cached && Date.now() - cached.at < SEAT_CACHE_MS) return cached.allowed;
  const d = reader ?? (await db());
  const rows = await d
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.isActive, true),
        ne(users.accessType, "passive"),
        kindFilter(kind)
      )
    );
  rows.sort(
    (a, b) =>
      Number(b.role === "admin") - Number(a.role === "admin") || a.id - b.id
  );
  const allowed = new Set(rows.slice(0, limit).map(r => r.id));
  seatHolders.set(key, { at: Date.now(), allowed });
  return allowed;
}

export const OVER_SEATS =
  "Your company has more people signed up than its plan includes, so your sign-in is paused. An administrator can add seats under Administration → Billing, or deactivate someone.";

/**
 * Refuses a person whose seat is beyond what the plan pays for. Administrators are never refused,
 * so someone can always add seats or deactivate people. Returns the message, or null when allowed.
 */
export async function seatHoldError(
  person: { id: number; isActive: boolean; accessType: string; role: string },
  account: CompanyAccount | null = currentAccount(),
  reader?: Reader
): Promise<string | null> {
  if (!account) return null;
  const kind = seatKindOf(person);
  if (!kind || person.role === "admin") return null;
  const limit = kind === "field" ? fieldSeatLimit(account) : seatLimit(account);
  if (limit === null) return null;
  const allowed = await allowedSeatHolders(account.id, kind, limit, reader);
  return allowed.has(person.id) ? null : OVER_SEATS;
}

/**
 * What a company's plan lets the background sweeps do. A suspended company gets nothing; a lapsed
 * (read-only) one gets only internal upkeep, with no email, webhook or Procore traffic leaving on
 * its behalf; webhooks and Procore need the Integrations module on the plan.
 */
export type SweepNeeds = "upkeep" | "outbound" | "integrations";
export function sweepAllowed(needs: SweepNeeds): boolean {
  let account;
  try {
    account = currentAccount();
  } catch {
    return false; // The company's account could not be confirmed: fail closed.
  }
  if (!account) return true; // No plans on this server.
  const access = accessFor(account);
  if (access === "blocked") return false;
  if (needs === "upkeep") return true;
  if (access !== "full") return false;
  return needs === "outbound" || hasModule(account, "integrations");
}

/** Company-wide assistant spend stop for the month, or null to use the server-wide setting. */
export function assistantBudgetUsd(): number | null {
  const account = currentAccount();
  if (!account) return null;
  if (!hasModule(account, "assistant")) return 0;
  return planCatalog()[account.plan].assistantBudgetUsd;
}
