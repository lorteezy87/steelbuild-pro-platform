import { describe, expect, it } from "vitest";
import {
  computeWeightList,
  plateWeightPsf,
  weightPerFoot,
} from "./steelWeight";
import { PIPE_SIZES } from "./steelShapes";
describe("nominal designation weights", () => {
  it.each([
    ["W12X26", 26],
    ["S10X25.4", 25.4],
    ["M6X4.4", 4.4],
    ["HP10X42", 42],
    ["C10X15.3", 15.3],
    ["MC12X31", 31],
    ["WT6X13", 13],
    ["MT4X3.25", 3.25],
    ["ST5X12.7", 12.7],
    ["w 12 × 26", 26],
    [" c10 x15.3 ", 15.3],
  ])("parses %s", (s, n) =>
    expect(weightPerFoot(String(s))).toMatchObject({
      plf: n,
      basis: "designation",
    })
  );
});
describe("formula weights", () => {
  it.each([
    ["L3-1/2X3X1/4", 5.3125],
    ["L4X4X1/2", 12.75],
    ["l 3 1/2 × 3 × 1/4", 5.3125],
    ["l 3 - 1 / 2 × 3 × 1 / 4", 5.3125],
    ["PL1/2X8", 13.6],
    ["FB1/4X3", 2.55],
    ["BAR1/4X3", 2.55],
    ["RB1", 2.67],
    ["ROD1", 2.67],
    ["SQ1", 3.4],
    ["HSS6.625X0.280", 10.69 * (6.625 - 0.28) * 0.28],
  ])("calculates %s", (s, n) => {
    const r = weightPerFoot(String(s));
    expect(r?.basis).toBe("formula");
    expect(r?.plf).toBeCloseTo(n as number, 8);
  });
  it.each([
    ["HSS6X6X1/4", 19.02],
    ["HSS4X4X1/4", 12.21],
    ["HSS8X4X3/8", 27.48],
    ["HSS3X3X3/16", 6.87],
  ])("matches AISC15 %s within 1.5%%", (s, n) => {
    const r = weightPerFoot(String(s));
    expect(r?.basis).toBe("formula");
    expect(Math.abs(r!.plf / (n as number) - 1)).toBeLessThan(0.015);
  });
  it("uses nominal wall and rounded corners, not .93t or sharp corners", () => {
    const r = weightPerFoot("HSS6X6X1/4")!;
    expect(r.plf).toBeCloseTo(
      3.4 * (2 * 0.25 * (6 + 6 - 0.5) - 3 * (4 - Math.PI) * 0.25 ** 2),
      10
    );
    expect(r.note).toContain("Nominal");
  });
  it("flags ignored angle fillets", () =>
    expect(weightPerFoot("L4X4X1/2")?.note).toContain("fillets ignored"));
  it("plate psf", () => {
    expect(plateWeightPsf(0.5)).toBeCloseTo(20.4);
    expect(plateWeightPsf(0)).toBeNull();
    expect(plateWeightPsf(-1)).toBeNull();
    expect(plateWeightPsf(Infinity)).toBeNull();
  });
});
describe("pipe table", () => {
  it.each([
    ["PIPE4STD", 10.79],
    ["Pipe 4 Std", 10.79],
    ["PIPE6STD", 18.97],
    ["PIPE8STD", 28.55],
    ["PIPE3XS", 10.25],
    ["PIPE2STD", 3.65],
    ["PIPE2XXS", 9.03],
  ])("matches %s", (s, n) => {
    const r = weightPerFoot(String(s));
    expect(r?.basis).toBe("table");
    expect(r?.plf).toBeCloseTo(n as number, 1);
  });
  for (const row of PIPE_SIZES)
    for (const schedule of ["STD", "XS", "XXS"] as const)
      it(`NPS ${row.nps} ${schedule} uses correct OD/wall`, () => {
        const r = weightPerFoot(`PIPE${row.nps}${schedule}`),
          t = row[schedule];
        if (t === null) expect(r).toBeNull();
        else expect(r?.plf).toBeCloseTo(10.69 * (row.od - t) * t, 10);
      });
  it.each(["PIPE1/2STD", "PIPE1-1/4XS", "PIPE1 1/2XXS", "PIPE2-1/2STD"])(
    "accepts fractional NPS %s",
    s => expect(weightPerFoot(s)).not.toBeNull()
  );
  it("does not confuse STD/XS with Sch40/80 at larger sizes", () => {
    expect(PIPE_SIZES.find(p => p.nps === 12)?.STD).toBe(0.375);
    expect(PIPE_SIZES.find(p => p.nps === 10)?.XS).toBe(0.5);
    expect(weightPerFoot("PIPE12XXS")?.plf).toBeCloseTo(10.69 * 11.75);
  });
});
describe("invalid or unsupported shapes", () => {
  it.each([
    "",
    "W12X0",
    "W0X26",
    "W12X26oops",
    "JOIST20K4",
    "HSS6X6X0",
    "HSS1X1X1/2",
    "HSS1X.5",
    "HSS6X6X1/0",
    "L3X3X3",
    "L3X3X0",
    "PL0X8",
    "SQ-1",
    "RBNaN",
    "PIPE7STD",
    "PIPE3-1/2XXS",
    "PIPE4SCH40",
    "FB1X2X3",
    "L1/0X3X1/4",
    "PL1ftX8",
    "HSS6inX6X1/4",
  ])("rejects %s", s => expect(weightPerFoot(s)).toBeNull());
});
describe("line-item totals", () => {
  const row = { qty: 2, designation: "W12X26", lengthInches: 120 };
  it("calculates each, subtotal, allowance, pounds and short tons", () => {
    const r = computeWeightList(
      [row, { qty: 1, designation: "PL1/2X8", lengthInches: 12 }],
      10
    );
    expect(r.valid).toBe(true);
    expect(r.rows[0]).toMatchObject({
      plf: 26,
      eachLb: 260,
      totalLb: 520,
      unknown: false,
    });
    expect(r.subtotalLb).toBeCloseTo(533.6);
    expect(r.allowanceLb).toBeCloseTo(53.36);
    expect(r.totalLb).toBeCloseTo(586.96);
    expect(r.tons).toBeCloseTo(0.29348);
  });
  it("flags unknowns; excludes them instead of inventing weight", () => {
    const r = computeWeightList([row, { ...row, designation: "UNKNOWN" }]);
    expect(r.valid).toBe(false);
    expect(r.unknownCount).toBe(1);
    expect(r.rows[1].eachLb).toBeNull();
    expect(r.totalLb).toBe(520);
  });
  it("override resolves unknowns; null uses automatic value", () => {
    expect(
      computeWeightList([{ ...row, designation: "UNKNOWN", plfOverride: 10 }])
        .totalLb
    ).toBe(200);
    expect(computeWeightList([{ ...row, plfOverride: null }]).totalLb).toBe(
      520
    );
    expect(computeWeightList([{ ...row, plfOverride: 0 }]).totalLb).toBe(0);
  });
  it.each([-1, 26, NaN, Infinity])("rejects allowance %s", p =>
    expect(computeWeightList([row], p).valid).toBe(false)
  );
  it.each([
    { ...row, qty: -1 },
    { ...row, qty: 1.5 },
    { ...row, qty: Infinity },
    { ...row, lengthInches: -1 },
    { ...row, lengthInches: NaN },
    { ...row, plfOverride: -1 },
    { ...row, plfOverride: NaN },
    { ...row, plfOverride: Infinity },
    { ...row, lengthInches: 1e308, plfOverride: 1e308 },
  ])("rejects invalid row %j", bad => {
    const r = computeWeightList([bad]);
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
    expect(r.rows[0].totalLb).toBeNull();
  });
  it("allows qty zero, length zero, 25% and empty list", () => {
    expect(computeWeightList([{ ...row, qty: 0 }], 25).totalLb).toBe(0);
    expect(computeWeightList([{ ...row, lengthInches: 0 }]).valid).toBe(true);
    expect(computeWeightList([]).totalLb).toBe(0);
  });
  it("does not mutate inputs", () => {
    const item = Object.freeze(row);
    expect(computeWeightList(Object.freeze([item]), 0).totalLb).toBe(520);
  });
});
