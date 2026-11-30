import { describe, expect, it } from "vitest";
import {
  assemblySources,
  buildStairSetDraft,
  stairSetDraftSchema,
  type StairSetPage,
} from "@shared/stairSet";
import {
  profileSheets,
  stairProfileSetSchema,
  STAIR_PROFILE_TEMPLATE,
} from "@shared/stairProfiles";
import { buildStairSetModel } from "./stairSetModel";
import { MD } from "./domain";
import { buildBatches } from "./three/buildBatches";
import { buildWorkspaceCatalog } from "./workspaceModel";

/** A made-up three-stair job. Nothing here comes from a real drawing set. */
const SET = stairProfileSetSchema.parse({
  v: 1,
  ns: "tower",
  title: "Tower",
  marker: "TOWER",
  profiles: [
    {
      number: 1,
      name: "Stair 1",
      prefix: "T1",
      sheetCount: 4,
      extraSheets: ["T100"],
      plan: "T101",
      elevation: "T103",
      levels: [0, 8, 16.5, 24.5, 32.5],
      risers: [14, 15, 14, 14],
      width: 4.5,
      separation: 6,
      landingDepth: 4.5,
      envelope: 13,
    },
    {
      number: 2,
      name: "Stair 2",
      prefix: "T2",
      sheetCount: 3,
      plan: "T201",
      elevation: "T203",
      levels: [0, 5.125, 10.25, 16.5],
      risers: [9, 9, 11],
      width: 4.5,
      separation: 6,
      landingDepth: 5.25,
      envelope: 11,
      envelopes: [8.25, 8.25, null],
    },
    {
      number: 3,
      name: "Stair 3",
      prefix: "T3",
      sheetCount: 2,
      plan: "T301",
      elevation: "T302",
      levels: [1, 6, 11, 16.5],
      risers: [9, 9, 10],
      width: 4.5,
      separation: 5.5,
      landingDepth: 6,
      envelope: 7.5,
      notes: ["Top connection is estimated; check the section before use."],
    },
  ],
});
const build = (
  input: StairSetPage[],
  previous?: Parameters<typeof buildStairSetDraft>[2]
) => buildStairSetDraft(SET, input, previous);

const page = (sheet: string, parts: string[]): StairSetPage => ({
  sheetId: Number(sheet.replace(/\D/g, "")),
  sheet,
  rev: 1,
  page: 1,
  parts: ["TOWER", ...parts],
});
const pages = () => [
  page("T101", ["EL.0'-0", "EL.8'-0", "13T@11=11'-11"]),
  page("T103", ["EL.16'-6", "EL.32'-6", "14T@11=12'-10"]),
  page("T201", [
    "EL.0'-0",
    "EL.5'-1 1/2",
    "8 EQ.TREAD@11=7'-4",
    "ALL RAILS ON HOLD",
  ]),
  page("T203", ["EL.16'-6", "EL.10'-3", "9T@11=8'-3"]),
  page("T301", [
    "EL.1'-0",
    "EL.6'-0",
    "EL.11'-0",
    "EL.16'-6",
    "T.O.S EL.5'-3",
    "8 EQ.TREADS@0'-11=7'-4",
  ]),
  page("T302", ["9 EQ.RISER@6 13/16(-3/16)=5'-1 1/8"]),
];
describe("multi-flight stair set built from a job's layout profile", () => {
  it("does not count blank or unrelated sheets as complete coverage", () => {
    const input = pages();
    for (const sheet of profileSheets(SET).filter(
      s => !input.some(p => p.sheet === s)
    ))
      input.push({
        ...page(sheet, []),
        parts: sheet === "T102" ? ["UNRELATED PROJECT"] : [],
      });
    const draft = build(input);
    expect(draft.completeSources).toBe(false);
    expect(draft.issues.join(" ")).toMatch(/unreadable|unrelated/i);
  });
  it("does not transfer component translations after flight geometry edits", () => {
    const draft = build(pages());
    const piece = buildStairSetModel(draft).model.pieces.find(
      p => p.seq === "Railings"
    )!;
    draft.overrides[piece.key] = { dx: 100, dy: 0, dz: 0 };
    const flight = draft.assemblies[0].flights[0].flight;
    flight.risers! += 1;
    flight.run! += 5;
    expect(
      buildStairSetModel(draft).model.pieces.some(p => p.key === piece.key)
    ).toBe(false);
  });
  it("flags standalone HOLD notes in Stair 3", () => {
    const input = pages();
    input.find(p => p.sheet === "T301")!.parts.push("HOLD");
    expect(build(input).assemblies[2].hold).toBe(true);
  });
  it("creates all three bounded assemblies without per-flight inputs and keeps estimates explicit", () => {
    const result = build(pages());
    expect(result.assemblies.map(a => a.number)).toEqual([1, 2, 3]);
    expect(result.assemblies.map(a => a.flights.length)).toEqual([4, 3, 3]);
    expect(result.assemblies[0].flights[0].flight.top).toBe(8);
    expect(result.assemblies[2].flights[0].flight.bottom).toBe(1);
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
    expect(stairSetDraftSchema.safeParse(result).success).toBe(true);
  });
  it("deduplicates repeated pages and keeps deterministic IDs", () => {
    const a = build(pages()),
      b = build([...pages(), ...pages()]);
    expect(b.sourceKey).toBe(a.sourceKey);
    expect(b.assemblies).toEqual(a.assemblies);
  });
  it("refuses unrelated drawings and leaves unsupported stair families absent", () => {
    expect(() => build([page("S101", ["FRAMING"])])).toThrow(/Tower/);
    const a = build(pages().filter(p => p.sheet.startsWith("T1")));
    expect(a.assemblies.map(a => a.number)).toEqual([1]);
    expect(a.issues.join(" ")).toMatch(/Stair 2/);
  });
  it("detects conflicting equations and source changes, retaining overrides only for identical evidence", () => {
    const input = pages();
    input.push(page("T202", ["11T@11=10'-0"]));
    const a = build(input);
    expect(a.issues.join(" ")).toMatch(/equation/);
    a.assemblies[0].flights[0].flight.width = 5;
    a.assemblies[0].flights[0].edited = true;
    const b = build(input, a);
    expect(b.assemblies[0].flights[0].flight.width).toBe(5);
    input[0] = { ...input[0], rev: 2 };
    const c = build(input, a);
    expect(c.sourceKey).not.toBe(a.sourceKey);
    expect(c.assemblies[0].flights[0].edited).toBe(false);
  });
  it("rejects duplicate identities and ignores invalid preview translations", () => {
    const draft = build(pages());
    const first = buildStairSetModel(draft).model.pieces[0];
    draft.overrides[first.key] = { dx: Infinity, dy: 0, dz: 0 };
    expect(buildStairSetModel(draft).model.pieces[0].p0).toEqual(first.p0);
    expect(stairSetDraftSchema.safeParse(draft).success).toBe(false);
    draft.overrides = {};
    draft.assemblies[0].flights.push(draft.assemblies[0].flights[0]);
    expect(stairSetDraftSchema.safeParse(draft).success).toBe(false);
  });
  it("renders shared landings once, separates assemblies, and preserves both manual/generated settings", () => {
    const draft = build(pages());
    const model = buildStairSetModel(draft).model;
    expect(model.pieces.filter(p => p.seq === "Landings")).toHaveLength(10);
    expect(new Set(model.pieces.map(p => p.key)).size).toBe(
      model.pieces.length
    );
    expect(model.pieces.every(p => p.tone === "auto")).toBe(true);
    const built = buildBatches(model, { accelerate: false });
    expect(built.bounds.max[2]).toBeGreaterThan(32);
    expect(built.steel.every(b => [...b.position].every(Number.isFinite))).toBe(
      true
    );
    expect(
      MD.cleanSettings({ ...MD.noSettings(), stairs: [], stairSet: draft })
        .stairSet
    ).toEqual(draft);
  });
  it("names every component from the set's own key, so two jobs never share identities", () => {
    const draft = build(pages());
    expect(draft.ns).toBe("tower");
    expect(draft.assemblies[0].flights[0].flight.id).toBe("tower-1-flight-1");
    expect(draft.assemblies[1].landings[0].id).toBe("tower-2-landing-1");
    const other = buildStairSetDraft(
      stairProfileSetSchema.parse({ ...SET, ns: "annex", title: "Annex" }),
      pages()
    );
    expect(other.assemblies[0].flights[0].flight.id).toBe("annex-1-flight-1");
  });
  it("uses a per-flight footprint where the profile gives one", () => {
    const flights = build(pages()).assemblies[1].flights.map(f => f.flight);
    expect(flights[0].y).toBe(8.25);
    expect(flights[2].y).toBe(11);
  });
  it("carries the profile's cautions onto that stair only", () => {
    const draft = build(pages());
    expect(draft.assemblies[2].issues.join(" ")).toMatch(/Top connection/);
    expect(draft.assemblies[0].issues.join(" ")).not.toMatch(/Top connection/);
  });
  it("needs the marker word only when the profile sets one", () => {
    const unmarked = pages().map(p => ({ ...p, parts: p.parts.slice(1) }));
    expect(() => build(unmarked)).toThrow(/Tower/);
    const { marker: _marker, ...rest } = SET;
    const open = buildStairSetDraft(
      stairProfileSetSchema.parse(rest),
      unmarked
    );
    expect(open.assemblies.map(a => a.number)).toEqual([1, 2, 3]);
  });
  it("ties each stair to its own sheets, and verification groups to the set's title", () => {
    const draft = build([...pages(), page("T100", ["ISOMETRIC"])]);
    expect(
      assemblySources(draft, draft.assemblies[1]).map(s => s.sheet)
    ).toEqual(["T201", "T203"]);
    const sheets = pages().map(p => ({
      id: p.sheetId,
      sheet: p.sheet,
      revs: [{ n: 1 }],
    }));
    const catalog = buildWorkspaceCatalog(sheets as never, [], {
      ...MD.noSettings(),
      stairSet: draft,
    });
    expect(catalog.length).toBeGreaterThan(0);
    expect(catalog.every(p => p.key.startsWith("tower:"))).toBe(true);
    expect([...new Set(catalog.map(p => p.scope))]).toEqual([
      "Tower Stair 1",
      "Tower Stair 2",
      "Tower Stair 3",
    ]);
  });
});

describe("stair layout profile", () => {
  it("accepts the blank template people download", () => {
    expect(
      stairProfileSetSchema.safeParse(STAIR_PROFILE_TEMPLATE).success
    ).toBe(true);
  });
  it("rejects a riser list that does not match the levels", () => {
    const bad = structuredClone(SET) as { profiles: { risers: number[] }[] };
    bad.profiles[0].risers = [14, 15];
    const result = stairProfileSetSchema.safeParse(bad);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/one fewer/);
  });
  it("rejects levels that do not rise, two stairs with one number, and unsafe keys", () => {
    const flat = structuredClone(SET) as { profiles: { levels: number[] }[] };
    flat.profiles[0].levels = [0, 8, 8, 24.5, 32.5];
    expect(stairProfileSetSchema.safeParse(flat).success).toBe(false);
    const twin = structuredClone(SET) as { profiles: { number: number }[] };
    twin.profiles[1].number = 1;
    expect(stairProfileSetSchema.safeParse(twin).success).toBe(false);
    for (const ns of ["Tower", "a", "tower:1", "framing set"])
      expect(stairProfileSetSchema.safeParse({ ...SET, ns }).success).toBe(
        false
      );
  });
  it("lists the sheets a profile covers, in upper case", () => {
    const lower = stairProfileSetSchema.parse({
      ...SET,
      profiles: [
        { ...SET.profiles[2], prefix: "t3", plan: "t301", elevation: "t302" },
      ],
    });
    expect(profileSheets(lower)).toEqual(["T301", "T302"]);
    expect(profileSheets(undefined)).toEqual([]);
  });
});
