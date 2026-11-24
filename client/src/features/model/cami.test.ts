import { describe, expect, it } from "vitest";
import { buildCamiDraft, camiDraftSchema, type CamiPage } from "@shared/cami";
import { buildCamiModel } from "./camiModel";
import { CAMI_SHEETS } from "@shared/camiProfiles";
import { MD } from "./domain";
import { buildBatches } from "./three/buildBatches";

const page = (sheet: string, parts: string[]): CamiPage => ({
  sheetId: Number(sheet.replace(/\D/g, "")),
  sheet,
  rev: 1,
  page: 1,
  parts: ["CAMI", ...parts],
});
const pages = () => [
  page("E3101", ["EL.0'-0", "EL.7'-11 5/8", "13T@11=11'-11"]),
  page("E3107", [
    "EL.16'-6",
    "EL.32'-6",
    "EL.105'-0",
    "14R@6 13/16(+1/4)=7'-11 5/8",
    "15R@6 13/16(+3/16)=8'-6 3/8",
    "14T@11=12'-10",
  ]),
  page("E3201", [
    "EL.0'-0",
    "EL.5'-1 7/16",
    "8 EQ.TREAD@11=7'-4",
    "ALL RAILS ON HOLD",
  ]),
  page("E3209", [
    "EL.16'-6",
    "EL.90'-6",
    "9R@6 13/16(+1/8)=5'-1 7/16",
    "9T@11=8'-3",
  ]),
  page("E3301", [
    "EL.0'-10 7/8",
    "EL.6'-0",
    "EL.11'-1 1/8",
    "EL.16'-6",
    "T.O.S EL.5'-3",
    "8 EQ.TREADS@0'-11=7'-4",
  ]),
  page("E3302", ["9 EQ.RISER@6 13/16(-3/16)=5'-1 1/8"]),
];
describe("automatic CAMI assembly", () => {
  it("does not count blank or unrelated sheets as complete coverage", () => {
    const input = pages();
    for (const sheet of CAMI_SHEETS.filter(
      s => !input.some(p => p.sheet === s)
    ))
      input.push({
        ...page(sheet, []),
        parts: sheet === "E3102" ? ["UNRELATED PROJECT"] : [],
      });
    const draft = buildCamiDraft(input);
    expect(draft.completeSources).toBe(false);
    expect(draft.issues.join(" ")).toMatch(/unreadable|unrelated/i);
  });
  it("does not transfer component translations after flight geometry edits", () => {
    const draft = buildCamiDraft(pages());
    const piece = buildCamiModel(draft).model.pieces.find(
      p => p.seq === "Railings"
    )!;
    draft.overrides[piece.key] = { dx: 100, dy: 0, dz: 0 };
    const flight = draft.assemblies[0].flights[0].flight;
    flight.risers! += 1;
    flight.run! += 5;
    expect(
      buildCamiModel(draft).model.pieces.some(p => p.key === piece.key)
    ).toBe(false);
  });
  it("flags standalone HOLD notes in Stair 3", () => {
    const input = pages();
    input.find(p => p.sheet === "E3301")!.parts.push("HOLD");
    expect(buildCamiDraft(input).assemblies[2].hold).toBe(true);
  });
  it("creates all three bounded assemblies without per-flight inputs and keeps estimates explicit", () => {
    const result = buildCamiDraft(pages());
    expect(result.assemblies.map(a => a.number)).toEqual([1, 2, 3]);
    expect(result.assemblies.map(a => a.flights.length)).toEqual([14, 14, 3]);
    expect(result.assemblies[0].flights[0].flight.top).toBe(7.96875);
    expect(result.assemblies[2].flights[0].flight.bottom).toBe(10.875 / 12);
    expect(result.assemblies[2].flights.some(f => f.flight.top === 5.25)).toBe(
      false
    );
    expect(
      result.assemblies.every(a =>
        a.flights.every(f => f.estimates.length > 0 && !f.flight.confirmed)
      )
    ).toBe(true);
    expect(result.completeSources).toBe(false);
    expect(result.issues.some(i => i.includes("Missing"))).toBe(true);
    expect(camiDraftSchema.safeParse(result).success).toBe(true);
  });
  it("deduplicates repeated pages and keeps deterministic IDs", () => {
    const a = buildCamiDraft(pages()),
      b = buildCamiDraft([...pages(), ...pages()]);
    expect(b.sourceKey).toBe(a.sourceKey);
    expect(b.assemblies).toEqual(a.assemblies);
  });
  it("refuses unrelated drawings and leaves unsupported stair families absent", () => {
    expect(() => buildCamiDraft([page("S101", ["FRAMING"])])).toThrow(/CAMI/);
    const a = buildCamiDraft(pages().filter(p => p.sheet.startsWith("E31")));
    expect(a.assemblies.map(a => a.number)).toEqual([1]);
    expect(a.issues.join(" ")).toMatch(/Stair 2/);
  });
  it("detects conflicting equations and source changes, retaining overrides only for identical evidence", () => {
    const input = pages();
    input.push(page("E3207", ["11T@11=10'-0"]));
    const a = buildCamiDraft(input);
    expect(a.issues.join(" ")).toMatch(/equation/);
    a.assemblies[0].flights[0].flight.width = 5;
    a.assemblies[0].flights[0].edited = true;
    const b = buildCamiDraft(input, a);
    expect(b.assemblies[0].flights[0].flight.width).toBe(5);
    input[0] = { ...input[0], rev: 2 };
    const c = buildCamiDraft(input, a);
    expect(c.sourceKey).not.toBe(a.sourceKey);
    expect(c.assemblies[0].flights[0].edited).toBe(false);
  });
  it("rejects duplicate identities and ignores invalid preview translations", () => {
    const draft = buildCamiDraft(pages());
    const first = buildCamiModel(draft).model.pieces[0];
    draft.overrides[first.key] = { dx: Infinity, dy: 0, dz: 0 };
    expect(buildCamiModel(draft).model.pieces[0].p0).toEqual(first.p0);
    expect(camiDraftSchema.safeParse(draft).success).toBe(false);
    draft.overrides = {};
    draft.assemblies[0].flights.push(draft.assemblies[0].flights[0]);
    expect(camiDraftSchema.safeParse(draft).success).toBe(false);
  });
  it("renders shared landings once, separates assemblies, and preserves both manual/generated settings", () => {
    const draft = buildCamiDraft(pages());
    const model = buildCamiModel(draft).model;
    expect(model.pieces.filter(p => p.seq === "Landings")).toHaveLength(31);
    expect(new Set(model.pieces.map(p => p.key)).size).toBe(
      model.pieces.length
    );
    expect(model.pieces.every(p => p.tone === "auto")).toBe(true);
    const built = buildBatches(model, { accelerate: false });
    expect(built.bounds.max[2]).toBeGreaterThan(105);
    expect(built.steel.every(b => [...b.position].every(Number.isFinite))).toBe(
      true
    );
    expect(
      MD.cleanSettings({ ...MD.noSettings(), stairs: [], cami: draft }).cami
    ).toEqual(draft);
  });
});
