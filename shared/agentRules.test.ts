import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AGENT_KEYS } from "./agents";
import {
  DEFAULT_THRESHOLDS,
  isMuted,
  isRule,
  resolveThresholds,
  RULES,
  THRESHOLD_KEYS,
  thresholdError,
  THRESHOLDS,
} from "./agentRules";

describe("agent rules", () => {
  it("lists every rule the checks raise", () => {
    expect(Object.keys(RULES).sort()).toEqual([...AGENT_KEYS].sort());
    for (const agent of AGENT_KEYS) {
      const src = readFileSync(`server/services/agents/${agent}.ts`, "utf8");
      // rule: "x", and the two-way form rule: cond ? "x" : "y".
      const raised = new Set<string>();
      for (const m of src.matchAll(/\brule:\s*"([a-z_]+)"/g)) raised.add(m[1]);
      for (const m of src.matchAll(
        /\brule:\s*[^,\n]*\?\s*"([a-z_]+)"\s*:\s*"([a-z_]+)"/g
      )) {
        raised.add(m[1]);
        raised.add(m[2]);
      }
      expect(raised.size, `${agent} raises at least one rule`).toBeGreaterThan(
        0
      );
      expect([...raised].sort(), `rules of ${agent}`).toEqual(
        Object.keys(RULES[agent]).sort()
      );
    }
    expect(isRule("crew", "no_hours")).toBe(true);
    expect(isRule("crew", "nope")).toBe(false);
    expect(isRule("nope", "no_hours")).toBe(false);
  });

  it("gives every threshold a default inside its own range", () => {
    for (const k of THRESHOLD_KEYS) {
      const d = THRESHOLDS[k];
      expect(d.min, k).toBeLessThanOrEqual(d.def);
      expect(d.def, k).toBeLessThanOrEqual(d.max);
      expect(thresholdError(k, d.def), k).toBeNull();
    }
    expect(DEFAULT_THRESHOLDS.PAY_APP_FROM_DAY).toBeLessThanOrEqual(
      DEFAULT_THRESHOLDS.PAY_APP_DUE_DAY
    );
  });

  it("refuses a value outside the range or not a whole number", () => {
    expect(thresholdError("APPROVAL_DAYS", 4)).toMatch(/from 5 to 30/);
    expect(thresholdError("APPROVAL_DAYS", 31)).toMatch(/from 5 to 30/);
    expect(thresholdError("APPROVAL_DAYS", 7.5)).toMatch(/whole number/);
    expect(thresholdError("APPROVAL_DAYS", 5)).toBeNull();
    expect(thresholdError("CO_HIGH_DOLLARS", 2_000_000)).toMatch(
      /1,000 to 1,000,000/
    );
  });

  it("resolves saved thresholds over the defaults, ignoring what is not valid", () => {
    expect(resolveThresholds(null)).toEqual(DEFAULT_THRESHOLDS);
    expect(resolveThresholds("nonsense")).toEqual(DEFAULT_THRESHOLDS);
    expect(resolveThresholds([7])).toEqual(DEFAULT_THRESHOLDS);
    const t = resolveThresholds({
      APPROVAL_DAYS: 15,
      IN_TRANSIT_DAYS: 99,
      CO_OPEN_DAYS: "21",
      MADE_UP: 3,
    });
    expect(t.APPROVAL_DAYS).toBe(15);
    expect(t.IN_TRANSIT_DAYS).toBe(DEFAULT_THRESHOLDS.IN_TRANSIT_DAYS);
    expect(t.CO_OPEN_DAYS).toBe(DEFAULT_THRESHOLDS.CO_OPEN_DAYS);
    expect(t).not.toHaveProperty("MADE_UP");
    // A due day saved before the from day is pulled up to it.
    expect(
      resolveThresholds({ PAY_APP_FROM_DAY: 27, PAY_APP_DUE_DAY: 22 })
    ).toMatchObject({ PAY_APP_FROM_DAY: 27, PAY_APP_DUE_DAY: 27 });
  });

  it("mutes an agent or one rule on one job, through a day", () => {
    const mutes = [
      { projectId: 1, agent: "crew", rule: null, until: null },
      { projectId: 2, agent: "delivery", rule: "late", until: "2026-12-10" },
    ];
    const f = (projectId: number | null, agent: string, rule: string) => ({
      projectId,
      agent,
      rule,
    });
    expect(isMuted(mutes, f(1, "crew", "no_hours"), "2026-12-09")).toBe(true);
    expect(isMuted(mutes, f(1, "schedule", "overdue"), "2026-12-09")).toBe(
      false
    );
    expect(isMuted(mutes, f(3, "crew", "no_hours"), "2026-12-09")).toBe(false);
    expect(isMuted(mutes, f(2, "delivery", "late"), "2026-12-10")).toBe(true);
    expect(isMuted(mutes, f(2, "delivery", "late"), "2026-12-11")).toBe(false);
    expect(isMuted(mutes, f(2, "delivery", "short"), "2026-12-09")).toBe(false);
    // A finding with no job is never muted by a job.
    expect(isMuted(mutes, f(null, "crew", "no_hours"), "2026-12-09")).toBe(
      false
    );
  });
});
