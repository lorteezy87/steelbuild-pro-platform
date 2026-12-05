import { describe, expect, it } from "vitest";
import {
  assertDecidedAsSeen,
  decisionStamp,
  logItemStamp,
} from "./decisionStamp";

describe("decision fingerprints", () => {
  it("are stable, order-free, and change with any shown value", () => {
    const a = decisionStamp({ hours: 8, entryDate: "2026-12-01" });
    expect(decisionStamp({ entryDate: "2026-12-01", hours: 8 })).toBe(a);
    expect(decisionStamp({ hours: 10, entryDate: "2026-12-01" })).not.toBe(a);
    // A missing value and a null are the same thing to the person looking.
    expect(
      decisionStamp({ hours: 8, entryDate: "2026-12-01", notes: null })
    ).toBe(
      decisionStamp({ hours: 8, entryDate: "2026-12-01", notes: undefined })
    );
  });

  it("are keyed, so a masked amount cannot be guessed by hashing candidates", async () => {
    const { createHash } = await import("node:crypto");
    const plain = createHash("sha256")
      .update(JSON.stringify([["amount", 1200]]))
      .digest("base64url")
      .slice(0, 22);
    expect(decisionStamp({ amount: 1200 })).not.toBe(plain);
  });

  it("refuse a decision on any row changed or never shown", () => {
    const rows = [
      { id: 1, stamp: "a" },
      { id: 2, stamp: "b" },
    ];
    expect(() =>
      assertDecidedAsSeen(rows, [
        { id: 1, stamp: "a" },
        { id: 2, stamp: "b" },
      ])
    ).not.toThrow();
    expect(() =>
      assertDecidedAsSeen(rows, [
        { id: 1, stamp: "a" },
        { id: 2, stamp: "old" },
      ])
    ).toThrow(/One entry was changed/);
    expect(() => assertDecidedAsSeen(rows, [])).toThrow(
      /2 entries were changed/
    );
  });

  it("follow a log item's fields, state and custom values, not its clocks", () => {
    const item = {
      projectId: 1,
      stateId: 3,
      title: "CO 7",
      slaDueAt: new Date("2026-12-01"),
      score: 4,
    };
    const defs = [
      { key: "amount", fieldType: "currency" },
      { key: "days_open", fieldType: "formula" },
    ];
    const base = logItemStamp(item, { amount: 5000, days_open: 3 }, defs);
    expect(
      logItemStamp(
        { ...item, slaDueAt: new Date("2026-12-09"), score: 9 },
        { amount: 5000, days_open: 11 },
        defs
      )
    ).toBe(base);
    expect(logItemStamp(item, { amount: 7500, days_open: 3 }, defs)).not.toBe(
      base
    );
    expect(
      logItemStamp({ ...item, stateId: 4 }, { amount: 5000 }, defs)
    ).not.toBe(base);
  });
});
