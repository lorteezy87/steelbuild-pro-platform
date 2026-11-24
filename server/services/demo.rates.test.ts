import { describe, expect, it } from "vitest";
import { JOB_ROLE_PRESETS } from "../bootstrap/presets";
import { DEMO_CREW_ROLES, missingDemoRates } from "./demo";

describe("demo data labor rates", () => {
  // Demo daily reports are approved, which posts labor; posting refuses a $0 rate. A crew role name that drifts
  // from the presets ("Apprentice" vs "Apprentice Ironworker") made "Load demo data" fail half-way.
  it("every demo crew role is a preset role with a cost rate", () => {
    expect(missingDemoRates(JOB_ROLE_PRESETS)).toEqual([]);
    for (const name of DEMO_CREW_ROLES)
      expect(JOB_ROLE_PRESETS.map(role => role.name)).toContain(name);
  });

  it("reports roles that were renamed, removed or zeroed, before anything is written", () => {
    const roles = JOB_ROLE_PRESETS.filter(role => role.name !== "Welder").map(
      role => (role.name === "Foreman" ? { ...role, costRate: 0 } : role)
    );
    expect(missingDemoRates(roles)).toEqual(["Foreman", "Welder"]);
  });
});
