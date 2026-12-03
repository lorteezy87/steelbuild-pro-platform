import { beforeEach, describe, expect, it } from "vitest";
import type { CompanyAccount } from "../control/store";
import { forgetSeatHolders, OVER_SEATS, seatHoldError } from "./entitlements";

const account = (change: Partial<CompanyAccount> = {}): CompanyAccount => ({
  id: "acme",
  name: "Acme Erectors",
  status: "active",
  plan: "team",
  seats: 3,
  subscriptionStatus: "active",
  trialEndsAt: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  billingEmail: null,
  ...change,
});

type Row = { id: number; role: string };
/** Stands in for the database: returns the given seat holders for any query. */
const reader = (rows: Row[]) =>
  ({
    select: () => ({
      from: () => ({ where: async () => rows.map(r => ({ ...r })) }),
    }),
  }) as never;

const person = (id: number, role = "user") => ({
  id,
  role,
  isActive: true,
  accessType: "full",
});

// Ten office users, seats reduced from 10 to 3 in the billing portal; user 9 is an admin.
const holders: Row[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id => ({
  id,
  role: id === 9 ? "admin" : "user",
}));

describe("seat limit after a downgrade", () => {
  beforeEach(() => forgetSeatHolders());

  it("keeps admins first, then the earliest-added people, up to the paid seats", async () => {
    const a = account({ seats: 3 });
    const r = reader(holders);
    // Admin 9 takes a seat, leaving two for users 1 and 2.
    expect(await seatHoldError(person(1), a, r)).toBeNull();
    expect(await seatHoldError(person(2), a, r)).toBeNull();
    expect(await seatHoldError(person(3), a, r)).toBe(OVER_SEATS);
    expect(await seatHoldError(person(10), a, r)).toBe(OVER_SEATS);
  });

  it("never refuses an administrator, so someone can fix billing", async () => {
    const r = reader([1, 2, 3, 4].map(id => ({ id, role: "admin" })));
    expect(
      await seatHoldError(person(4, "admin"), account({ seats: 1 }), r)
    ).toBeNull();
  });

  it("allows everyone while the company is within its seats", async () => {
    const r = reader(holders);
    for (const h of holders)
      expect(
        await seatHoldError(person(h.id, h.role), account({ seats: 10 }), r)
      ).toBeNull();
  });

  it("does nothing where plans do not apply or the person holds no seat", async () => {
    expect(await seatHoldError(person(10), null, reader(holders))).toBeNull();
    expect(
      await seatHoldError(
        { ...person(10), accessType: "passive" },
        account({ seats: 1 }),
        reader(holders)
      )
    ).toBeNull();
  });
});
