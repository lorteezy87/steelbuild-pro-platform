import { describe, expect, it, vi } from "vitest";

// The modules under test import the database and bootstrap; nothing here touches either.
vi.mock("../../db", () => ({ db: async () => null }));
vi.mock("../../bootstrap", () => ({
  getSetting: async (_k: string, fallback: unknown) => fallback,
  setSetting: async () => {},
}));

import { allowed } from "./index";
import { stageDue } from "./remind";
import { describeChange } from "./settings";
import type { AgentFinding } from "../../../shared/agents";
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

  it("drops findings of rules switched off and of agents muted on a job", () => {
    const f = (rule: string, projectId: number | null): AgentFinding => ({
      rule,
      subject: `${rule}${projectId}`,
      projectId,
      severity: "medium",
      title: rule,
      why: rule,
    });
    const found = [f("no_hours", 1), f("no_hours", 2), f("short", 1)];
    const none = { today: "2026-12-09", off: new Set<string>(), mutes: [] };
    // Nothing set: the same list comes back.
    expect(allowed(none, "crew", found)).toBe(found);
    expect(
      allowed({ ...none, off: new Set(["crew:short"]) }, "crew", found).map(
        x => x.subject
      )
    ).toEqual(["no_hours1", "no_hours2"]);
    // The same rule key on another agent is not switched off.
    expect(
      allowed({ ...none, off: new Set(["delivery:short"]) }, "crew", found)
    ).toHaveLength(3);
    expect(
      allowed(
        {
          ...none,
          mutes: [{ projectId: 1, agent: "crew", rule: null, until: null }],
        },
        "crew",
        found
      ).map(x => x.subject)
    ).toEqual(["no_hours2"]);
    // A mute that ended yesterday no longer applies.
    expect(
      allowed(
        {
          ...none,
          mutes: [
            { projectId: 1, agent: "crew", rule: "short", until: "2026-12-08" },
          ],
        },
        "crew",
        found
      )
    ).toHaveLength(3);
  });

  it("describes a change in words", () => {
    expect(describeChange("rule", "crew:no_hours")).toBe(
      "Crew & manpower: Rostered crew with no hours"
    );
    expect(describeChange("threshold", "APPROVAL_DAYS")).toBe(
      "Flag sheets out for approval longer than"
    );
    expect(describeChange("mute", "25-101: Deliveries, Load late")).toBe(
      "25-101: Deliveries, Load late"
    );
  });
});
