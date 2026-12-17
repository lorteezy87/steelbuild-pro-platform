import { describe, expect, it } from "vitest";
import { certStatus, daysLeft, jhaProblems, JHA_TEMPLATES } from "./safety";

describe("certification status", () => {
  it("expired, expiring within 30 days, current, no expiry", () => {
    expect(certStatus("2026-12-16", "2026-12-17")).toBe("expired");
    expect(certStatus("2026-12-17", "2026-12-17")).toBe("expiring");
    expect(certStatus("2027-01-16", "2026-12-17")).toBe("expiring");
    expect(certStatus("2027-01-17", "2026-12-17")).toBe("current");
    expect(certStatus(null, "2026-12-17")).toBe("no_expiry");
    expect(daysLeft("2026-12-10", "2026-12-17")).toBe(-7);
  });
});

describe("JHA checks", () => {
  it("every template is complete as shipped", () => {
    for (const t of JHA_TEMPLATES)
      expect(
        jhaProblems({ kind: "jha", steps: t.steps, ppe: t.ppe, notes: "" })
      ).toEqual([]);
  });
  it("names the missing part; a toolbox talk needs talking points", () => {
    expect(
      jhaProblems({
        kind: "jha",
        steps: [{ step: "Rig", hazards: "", controls: "Tag lines" }],
        ppe: [],
        notes: "",
      })
    ).toEqual(["Step 1 has no hazards.", "Pick the PPE for the work."]);
    expect(
      jhaProblems({ kind: "toolbox", steps: [], ppe: [], notes: " " })
    ).toEqual(["Write the talking points."]);
  });
});
