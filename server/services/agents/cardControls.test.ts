import { describe, expect, it, vi } from "vitest";

// The modules under test import the database and bootstrap; nothing here touches either.
vi.mock("../../db", () => ({ db: async () => null }));
vi.mock("../../bootstrap", () => ({
  getSetting: async (_k: string, fallback: unknown) => fallback,
  setSetting: async () => {},
}));

import { stageDue } from "./remind";
import { MIN_DECISIONS_FOR_HINT, reasonHint } from "./stats";

describe("agent card controls", () => {
  it("reminds the day before need-by, and again once it has passed", () => {
    expect(stageDue("2026-12-12", "2026-12-09")).toBe(0);
    expect(stageDue("2026-12-11", "2026-12-09")).toBe(0);
    expect(stageDue("2026-12-10", "2026-12-09")).toBe(1);
    expect(stageDue("2026-12-09", "2026-12-09")).toBe(1);
    expect(stageDue("2026-12-08", "2026-12-09")).toBe(2);
  });

  it("reads a tuning hint from the reasons people give", () => {
    const n = MIN_DECISIONS_FOR_HINT;
    // Too few dismissals to say anything.
    expect(reasonHint({ too_tight: n - 1 }, n - 1)).toBeNull();
    expect(reasonHint({ too_tight: n }, n)).toMatch(/loosen/);
    expect(reasonHint({ handled: n }, n)).toMatch(/already handled/);
    expect(reasonHint({ not_applicable: n }, n)).toMatch(/some jobs/);
    expect(reasonHint({ wrong_person: n }, n)).toMatch(/wrong person/);
    // No one reason is half of the dismissals.
    expect(reasonHint({ too_tight: 2, handled: 2, other: 2 }, 10)).toBeNull();
    // "Other" says nothing about the rule.
    expect(reasonHint({ other: n }, n)).toBeNull();
    // Dismissals with no reason given count against the share.
    expect(reasonHint({ too_tight: 3 }, 10)).toBeNull();
  });
});
