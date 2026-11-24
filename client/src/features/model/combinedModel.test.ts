import { describe, expect, it } from "vitest";
import {
  inchFraction,
  newFlight,
  stairFlightsSchema,
  stairGroup,
  stringerMark,
  stringerSize,
  type StairFlight,
} from "@shared/stairs";
import { isStairKey, modelSource, withStairs } from "./combinedModel";
import type { Model, MPiece } from "./space";
import { buildStairs } from "./stairModel";

const flight = (
  name: string,
  extra: Partial<StairFlight> = {}
): StairFlight => ({
  ...newFlight(),
  id: name,
  name,
  run: 11,
  width: 4,
  bottom: 0,
  top: 7,
  risers: 12,
  rails: false,
  ...extra,
});
const empty = (): Model => ({
  pieces: [],
  cols: [],
  levels: [],
  seqs: [],
  groups: 0,
  unplaced: [],
  noElev: [],
});
const beam = (key: string, p0: [number, number], p1: [number, number]) =>
  ({ key, p0, p1, lvl: "Roof", seq: "7", st: "ok" }) as unknown as MPiece;
const framing = (): Model => ({
  ...empty(),
  pieces: [beam("b1", [0, 0], [30, 0]), beam("b2", [30, 0], [30, 40])],
  levels: [{ name: "Roof", tos: 14 }],
  seqs: ["7"],
  groups: 1,
});

describe("stair labels", () => {
  it("writes sizes and marks the way drawings do", () => {
    expect([0.3125, 0.5, 0.25, 12, 1.5, 0.3].map(inchFraction)).toEqual([
      "5/16",
      "1/2",
      "1/4",
      "12",
      "1-1/2",
      "0.3",
    ]);
    expect(stringerSize(newFlight())).toBe("HSS12X2X5/16");
    expect(
      stringerSize({ ...newFlight(), stringerShape: "plate", wall: 0.5 })
    ).toBe("PL1/2X12");
    expect(
      stringerSize({
        ...newFlight(),
        stringerShape: "channel",
        stringerWidth: 3,
      })
    ).toBe("C12 (3 flange)");
    expect(
      stringerMark({ name: "Stair 2 · L3 → L3 Int · ST3017 (lower flight)" })
    ).toBe("ST3017");
    expect(stringerMark({ name: "Stair 2 · L3 → L4", mark: " ST3020 " })).toBe(
      "ST3020"
    );
    expect(stringerMark({ name: "Stair 1 · L1 → L1 Int" })).toBe("");
    expect(
      ["Stair 2 · L3", "STAIR #03 flight", "stair B north", "North egress"].map(
        stairGroup
      )
    ).toEqual(["Stair 2", "Stair 3", "Stair B", "Stairs"]);
  });
  it("keeps flights saved before the new fields valid, and accepts the new ones", () => {
    expect(stairFlightsSchema.safeParse([flight("Stair 1")]).success).toBe(
      true
    );
    expect(
      stairFlightsSchema.safeParse([
        flight("Stair 1", { mark: "ST1001", stringerShape: "plate" }),
      ]).success
    ).toBe(true);
    expect(
      stairFlightsSchema.safeParse([
        { ...flight("Stair 1"), stringerShape: "tube" },
      ]).success
    ).toBe(false);
    const [a] = buildStairs([
      flight("Stair 2 · ST3017", { stringerShape: "plate", wall: 0.5 }),
    ]).pieces;
    expect(a).toMatchObject({
      mark: "ST3017",
      size: "PL1/2X12",
      shape: { t: "box", d: 12, b: 0.5 },
    });
  });
});

describe("the job's whole 3D model", () => {
  const flights = [
    flight("Stair 2 · L1 → L2 · ST3014", { confirmed: true }),
    flight("Stair 2 · L2 → L3", {
      x: 0,
      y: 6,
      bottom: 7,
      top: 14,
      heading: 180,
    }),
    flight("Stair 10 · L1 → L2"),
    flight("Stair 1 · L1 → L2"),
    flight("Stair 1 · unfinished", { run: null }),
  ];

  it("sets each stair down east of the framing, in stair order, without moving flights relative to each other", () => {
    const m = withStairs(framing(), framing(), flights);
    expect(m.stairLayers.map(l => [l.group, l.flights, l.checked])).toEqual([
      ["Stair 1", 1, 0],
      ["Stair 2", 2, 1],
      ["Stair 10", 1, 0],
    ]);
    expect(m.stairsNotDrawn).toEqual(["Stair 1 · unfinished"]);
    expect(m.pieces.slice(0, 2).map(p => p.key)).toEqual(["b1", "b2"]);
    const xs = (group: string) =>
      m.pieces.filter(p => p.lvl === group).flatMap(p => [p.p0[0], p.p1[0]]);
    const ys = (group: string) =>
      m.pieces.filter(p => p.lvl === group).flatMap(p => [p.p0[1], p.p1[1]]);
    expect(Math.min(...xs("Stair 1"))).toBeCloseTo(50, 6); // framing ends at x = 30, plus the 20 ft gap
    expect(Math.min(...ys("Stair 1"))).toBeCloseTo(0, 6); // south edges line up
    expect(Math.min(...xs("Stair 2"))).toBeCloseTo(
      Math.max(...xs("Stair 1")) + 20,
      6
    );
    expect(Math.min(...xs("Stair 10"))).toBeCloseTo(
      Math.max(...xs("Stair 2")) + 20,
      6
    );
    // The two Stair 2 flights moved together: same shift on both.
    const alone = buildStairs(flights.slice(0, 2)).pieces,
      placed = m.pieces.filter(p => p.lvl === "Stair 2");
    const shift = placed.map((p, i) => [
      p.p0[0] - alone[i].p0[0],
      p.p0[1] - alone[i].p0[1],
    ]);
    expect(new Set(shift.map(s => s.map(v => v.toFixed(6)).join())).size).toBe(
      1
    );
    expect(
      placed.every((p, i) => p.z === alone[i].z && p.endZ === alone[i].endZ)
    ).toBe(true);
    expect(m.levels.map(l => [l.name, l.tos])).toEqual([
      ["Roof", 14],
      ["Stair 1", 7],
      ["Stair 2", 14],
      ["Stair 10", 7],
    ]);
    expect(m.groups).toBe(4);
  });

  it("labels stringers only, and says where each piece came from", () => {
    const m = withStairs(empty(), empty(), flights.slice(0, 1), {}, id =>
      id === 9 ? "E3203" : undefined
    );
    const stair = m.pieces.filter(p => isStairKey(p.key));
    expect(stair.filter(p => p.mark).map(p => p.mark)).toEqual([
      "ST3014",
      "ST3014",
    ]);
    expect(stair[0].desc).toBe(
      "Stringer · Stair 2 · L1 → L2 · ST3014 · from the Stair builder"
    );
    expect(
      stair.find(p => /^tread 1 \(illustrative\) /.test(p.desc!))
    ).toMatchObject({ mark: "", size: "" });
    expect(stair[0].size).toBe("HSS12X2X5/16");
    expect(stair[0].sheet).toBe("Stair builder");
    expect(
      withStairs(empty(), empty(), [{ ...flights[0], sheetId: 9 }], {}, id =>
        id === 9 ? "E3203" : undefined
      ).pieces[0].sheet
    ).toBe("E3203");
    expect(withStairs(empty(), empty(), [flights[1]]).pieces[0].desc).toContain(
      "(not checked yet)"
    );
    // With no framing the first stair starts at the origin.
    expect(Math.min(...stair.flatMap(p => [p.p0[0], p.p1[0]]))).toBeCloseTo(
      0,
      6
    );
  });

  it("follows the level, sequence and accepted-only filters without moving anything", () => {
    const all = withStairs(framing(), framing(), flights);
    const justStair2 = withStairs(
      { ...framing(), pieces: [] },
      framing(),
      flights,
      { lvl: "Stair 2" }
    );
    expect(new Set(justStair2.pieces.map(p => p.lvl))).toEqual(
      new Set(["Stair 2"])
    );
    expect(justStair2.pieces[0].p0).toEqual(
      all.pieces.find(p => p.lvl === "Stair 2")!.p0
    );
    expect(
      withStairs(framing(), framing(), flights, { lvl: "Roof" }).pieces.map(
        p => p.key
      )
    ).toEqual(["b1", "b2"]);
    expect(
      withStairs(framing(), framing(), flights, { seq: "7" }).pieces.map(
        p => p.key
      )
    ).toEqual(["b1", "b2"]);
    const accepted = withStairs(framing(), framing(), flights, {
      done: true,
    }).pieces.filter(p => isStairKey(p.key));
    expect(new Set(accepted.map(p => p.rid))).toEqual(
      new Set(["Stair 2 · L1 → L2 · ST3014"])
    );
    // The filter list still offers every stair.
    expect(justStair2.levels.map(l => l.name)).toContain("Stair 10");
  });
});

describe("choosing which model to view", () => {
  it("offers a choice only when a built model and an uploaded model both exist", () => {
    expect(modelSource(null, true, false)).toEqual({
      source: "both",
      canChoose: false,
    });
    expect(modelSource("uploaded", true, false)).toEqual({
      source: "both",
      canChoose: false,
    }); // a saved choice never hides the only model
    expect(modelSource("built", false, true)).toEqual({
      source: "both",
      canChoose: false,
    });
    expect(modelSource(null, false, false)).toEqual({
      source: "both",
      canChoose: false,
    });
  });
  it("shows one model at a time by default, and keeps the saved choice", () => {
    expect(modelSource(null, true, true)).toEqual({
      source: "uploaded",
      canChoose: true,
    });
    expect(modelSource("built", true, true).source).toBe("built");
    expect(modelSource("both", true, true).source).toBe("both");
    expect(modelSource("nonsense", true, true).source).toBe("uploaded");
  });
});
