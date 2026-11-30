import { describe, expect, it } from "vitest";
import { newFlight } from "./stairs";
import {
  formatFeet,
  parseFeet,
  STAIR_FIELD_HELP,
  stairChecks,
  stairSheets,
  stairSteps,
} from "./stairGuide";

describe("reading lengths the way drawings print them", () => {
  it("accepts feet-inches, bare feet, inches and elevation prefixes", () => {
    expect(parseFeet("10'-1\"")).toBeCloseTo(10 + 1 / 12, 9);
    expect(parseFeet("10' 1 1/2\"")).toBeCloseTo(10.125, 9);
    expect(parseFeet("47'-0")).toBe(47);
    expect(parseFeet("8'-3")).toBeCloseTo(8.25, 9);
    expect(parseFeet("+47'-0\"")).toBe(47);
    expect(parseFeet("EL. +31'-6\"")).toBeCloseTo(31.5, 9);
    expect(parseFeet("T.O.S. 16'-2 1/4\"")).toBeCloseTo(16 + 2.25 / 12, 9);
    expect(parseFeet("10.5")).toBe(10.5);
    expect(parseFeet('121"')).toBeCloseTo(121 / 12, 9);
    expect(parseFeet("-2'-6\"")).toBeCloseTo(-2.5, 9);
    expect(parseFeet("4'")).toBe(4);
  });
  it("rejects what is not a length rather than guessing", () => {
    for (const bad of ["", "  ", "abc", "10'-13\"", "5 - 3", "10'-1\" x"])
      expect(parseFeet(bad)).toBeNull();
  });
  it("prints feet back as feet-inches", () => {
    expect(formatFeet(10 + 1 / 12)).toBe("10'-1\"");
    expect(formatFeet(47)).toBe("47'-0\"");
    expect(formatFeet(0.5)).toBe("0'-6\"");
    expect(formatFeet(0)).toBe("0'-0\"");
    expect(formatFeet(-2.5)).toBe("-2'-6\"");
    expect(parseFeet(formatFeet(0.5))).toBe(0.5);
    expect(formatFeet(null)).toBe("");
    expect(parseFeet(formatFeet(16 + 2.25 / 12))).toBeCloseTo(
      16 + 2.25 / 12,
      9
    );
  });
});

describe("guidance", () => {
  it("says where every entry field is found", () => {
    for (const help of Object.values(STAIR_FIELD_HELP)) {
      expect(help.label.length).toBeGreaterThan(3);
      expect(help.what.length).toBeGreaterThan(10);
      expect(help.where.length).toBeGreaterThan(10);
    }
    expect(STAIR_FIELD_HELP.run.view).toBe("plan");
    expect(STAIR_FIELD_HELP.top.view).toBe("section");
  });
  it("sorts a job's sheets into plan, section and detail views", () => {
    const sheets = [
      { id: 1, sheet: "K3212", title: "STAIR 2 SECTION & DETAILS" },
      { id: 2, sheet: "K3203", title: "STAIR 2 PLAN" },
      { id: 3, sheet: "K3209", title: "STAIR 2 ELEVATION" },
      { id: 4, sheet: "E1001", title: "ROOF FRAMING PLAN" },
      { id: 5, sheet: "K3201", title: "STAIR 2 PLAN" },
    ];
    const views = stairSheets(sheets);
    expect(views.plan.map(s => s.sheet)).toEqual(["K3201", "K3203"]);
    expect(views.section.map(s => s.sheet)).toEqual(["K3209", "K3212"]);
    expect(views.detail.map(s => s.sheet)).toEqual(["K3212"]);
    const more = [
      ...sheets,
      { id: 6, sheet: "K3303", title: "STAIR 3 PLAN" },
      { id: 7, sheet: "K3120", title: "STAIR 12 PLAN" },
    ];
    expect(
      stairSheets(more, "Stair 2 · L3 to L4").plan.map(s => s.sheet)
    ).toEqual(["K3201", "K3203"]);
    expect(
      stairSheets(more, "Stair #3 flight 1").plan.map(s => s.sheet)
    ).toEqual(["K3303"]);
    expect(stairSheets(more, "North stair").plan).toHaveLength(4);
    // No stair-titled sheets: fall back to every sheet rather than showing nothing.
    expect(
      stairSheets([{ id: 4, sheet: "S201", title: "FRAMING PLAN" }]).plan
    ).toHaveLength(1);
  });
  it("tracks the four steps of a flight", () => {
    const f = newFlight();
    expect(stairSteps(f).map(s => s.done)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(stairSteps(f)[0].missing).toEqual([
      "bottom elevation",
      "top elevation",
      "number of risers",
    ]);
    Object.assign(f, { bottom: 31.5, top: 24, risers: 12 });
    expect(stairSteps(f)[0].missing).toEqual([
      "top must be higher than bottom",
    ]);
    Object.assign(f, { top: 38.75, run: 10 + 1 / 12, width: 4 });
    expect(stairSteps(f).map(s => s.done)).toEqual([true, true, true, false]);
    f.confirmed = true;
    expect(stairSteps(f).every(s => s.done)).toBe(true);
  });
  it("works out riser and tread and flags sizes stairs do not normally have", () => {
    const f = {
      ...newFlight(),
      bottom: 31.5,
      top: 38.5,
      risers: 12,
      run: 10 + 1 / 12,
      width: 4,
    };
    expect(stairChecks(f)).toEqual([
      {
        tone: "ok",
        text: '12 risers at 7" · 11 treads at 11" · total rise 7\'-0"',
      },
    ]);
    expect(
      stairChecks({ ...f, risers: 11, run: (10 * 11) / 12 })
        .filter(c => c.tone === "warn")
        .map(c => c.text.slice(0, 18))
    ).toEqual(["Riser works out to"]);
    expect(stairChecks({ ...f, run: 8 })[1].text).toContain(
      'normally 11" or more'
    );
    expect(stairChecks({ ...f, run: 18 })[1].text).toContain(
      "may include a landing"
    );
    expect(stairChecks(newFlight())).toEqual([]);
  });
});
