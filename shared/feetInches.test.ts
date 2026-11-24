import { describe, expect, it } from "vitest";
import {
  parseLengthInches,
  formatFeetInches,
  evaluateLengthExpression,
  solveRightTriangle,
  feetToInches,
  inchesToFeet,
  inchesToMm,
  mmToInches,
  inchesToMeters,
  metersToInches,
} from "./feetInches";
describe("parseLengthInches", () => {
  it.each([
    [`12' 6-3/8"`, 150.375],
    [`12'-6 3/8"`, 150.375],
    [`12' 6 3/8"`, 150.375],
    [`12'6"`, 150],
    [`6-3/8"`, 6.375],
    [`6 3/8"`, 6.375],
    [`3/8"`, 0.375],
    [`150.375"`, 150.375],
    [`12.53'`, 150.36],
    ["12 ft 6 in", 150],
    ["12ft", 144],
    ["150mm", 150 / 25.4],
    ["150 mm", 150 / 25.4],
    ["0.5m", 500 / 25.4],
    [`-2' 3"`, -27],
    [`-6-3/8"`, -6.375],
    ["+2ft", 24],
    [`12′ 6⅜″`.replace("⅜", "-3/8"), 150.375],
    [".5 in", 0.5],
    [`1' 0"`, 12],
    [`150"`, 150],
    [`0'`, 0],
    [`2'6`, 30],
    ["1 feet 2 inches", 14],
    ["1/2", 0.5],
    ["0", 0],
  ] as const)("parses %s", (s, n) =>
    expect(parseLengthInches(s)).toBeCloseTo(n, 9)
  );
  it("applies default units only to bare values", () => {
    expect(parseLengthInches("2", "ft")).toBe(24);
    expect(parseLengthInches("25.4", "mm")).toBeCloseTo(1, 10);
    expect(parseLengthInches('2"', "ft")).toBe(2);
  });
  it.each([
    "",
    "junk",
    "12foo",
    "1/0",
    '1/0"',
    '2-1/0"',
    '2-9/8"',
    `2'12"`,
    `2'150"`,
    `2' -3"`,
    "NaN",
    "Infinity",
    "1 2",
    "--2",
    "2m 3mm",
    '2" garbage',
    "2..3",
    '2" + 1"',
  ])("rejects %s", s => expect(parseLengthInches(s)).toBeNull());
});
describe("formatFeetInches", () => {
  it.each([
    [150.375, `12' 6-3/8"`],
    [150.5, `12' 6-1/2"`],
    [-14.5, `-1' 2-1/2"`],
    [0, '0"'],
    [-0.001, '0"'],
    [0.375, '3/8"'],
    [144, `12' 0"`],
  ])("formats %s", (n, s) => expect(formatFeetInches(n as number)).toBe(s));
  it.each([8, 16, 32, 64])("rounds and carries at 1/%s", d => {
    expect(formatFeetInches(11 + (d - 0.25) / d, d)).toBe(`1' 0"`);
    expect(formatFeetInches(12 + 1 / d + 0.1 / d, d)).toBe(`1' 1/${d}"`);
    expect(formatFeetInches(1.5, d)).toBe('1-1/2"');
    expect(formatFeetInches(-12 - 1 / d, d)).toBe(`-1' 1/${d}"`);
  });
  it("carries 11 31/32 at 1/16", () =>
    expect(formatFeetInches(11 + 31 / 32)).toBe(`1' 0"`));
  it("supports total inches", () =>
    expect(formatFeetInches(150.375, 16, { inchesOnly: true })).toBe(
      '150-3/8"'
    ));
  it("rejects invalid precision", () => {
    expect(() => formatFeetInches(1, 0)).toThrow();
    expect(() => formatFeetInches(1, 1.5)).toThrow();
    expect(formatFeetInches(NaN)).toBe("—");
  });
  it("round-trips all four precisions and signs", () => {
    for (const d of [8, 16, 32, 64])
      for (let n = -500; n < 500; n += 13.137)
        expect(parseLengthInches(formatFeetInches(n, d))).toBeCloseTo(
          (Math.sign(n) * Math.round(Math.abs(n) * d)) / d,
          8
        );
  });
});
describe("typed expressions", () => {
  it("evaluates the requested construction example exactly", () => {
    const r = evaluateLengthExpression(`12' 6-3/8" + 4' 9-1/2"`);
    expect(r).toEqual({ ok: true, kind: "length", value: 207.875 });
    if (r.ok) expect(formatFeetInches(r.value)).toBe(`17' 3-7/8"`);
  });
  it.each([
    [`2' + 3'`, "length", 60],
    [`2' - 3'`, "length", -12],
    [`12'-6"`, "length", 150],
    [`6-3/8"`, "length", 6.375],
    [`12' - 6"`, "length", 138],
    [`12'-(6")`, "length", 138],
    ["2 + 3 * 4", "scalar", 14],
    ["(2+3)*4", "scalar", 20],
    [`-(2' + 3')`, "length", -60],
    [`-2' 3"`, "length", -27],
    [`2' × 3`, "length", 72],
    [`3 x 2'`, "length", 72],
    [`2' * 3'`, "area", 864],
    [`(2' * 3') / 2`, "area", 432],
    [`(2' * 3') / -2`, "area", -432],
    [`(2' * 3') + (1' * 1')`, "area", 1008],
    [`(2' * 3') - (1' * 1')`, "area", 720],
    [`(1' * 1') - (2' * 3')`, "area", -720],
    [`(2' * 3') - (2' * 3')`, "area", 0],
    [`(2' * 3') / 2'`, "length", 36],
    [`3' ÷ 2'`, "scalar", 1.5],
    [`3' / 2`, "length", 18],
    [`(2' * 3') * 2`, "area", 1728],
    [`2 * (2' * 3')`, "area", 1728],
    ["4 / 2", "scalar", 2],
    [`1/2" + 1/4"`, "length", 0.75],
    [`2' / -2`, "length", -12],
    [`1m + 25.4mm`, "length", 1000 / 25.4 + 1],
    [`2' - -3'`, "length", 60],
    ["12 feet 6 inches + 6 inch", "length", 156],
  ])("evaluates %s", (expr, kind, value) => {
    const r = evaluateLengthExpression(String(expr), "ft");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.kind).toBe(kind);
      expect(r.value).toBeCloseTo(value as number, 8);
    }
  });
  it.each([
    `2' + 3`,
    `2 - 3'`,
    `2' / 0`,
    `2' / 0"`,
    "1 / 0",
    `3/0"`,
    `2'12"`,
    "garbage",
    "",
    `2' 3'`,
    "((2)",
    "2)",
    "()",
    "2 ** 3",
    `(2'*3') * 1'`,
    `1' * (2'*3')`,
    `(2'*3') * (1'*1')`,
    `2 / 3'`,
    `(2'*3') + 1'`,
    `1' - (2'*3')`,
    `(2'*3') + 1`,
    `1 - (2'*3')`,
    `(2'*3') / (1'*1')`,
    `2' / (1'*1')`,
    `2 / (1'*1')`,
    `2' +`,
    `(2'*3') / 0`,
    `(2'*3') / (1 - 1)`,
    "9".repeat(400),
    `${"9".repeat(160)} * ${"9".repeat(160)}`,
  ])("errors on %s", expr => {
    const r = evaluateLengthExpression(expr);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(5);
  });
  it("explains mismatched units and zero division", () => {
    expect(evaluateLengthExpression(`2' + 3`)).toMatchObject({
      ok: false,
      error: "Can't add a length and a plain number",
    });
    expect(evaluateLengthExpression(`(2' * 3') + 1'`)).toMatchObject({
      ok: false,
      error: "Can't add an area and a length",
    });
    expect(evaluateLengthExpression(`1' - (2' * 3')`)).toMatchObject({
      ok: false,
      error: "Can't subtract a length and an area",
    });
    expect(evaluateLengthExpression("2 / 0")).toMatchObject({
      ok: false,
      error: "Can't divide by zero",
    });
    expect(evaluateLengthExpression(`(2' * 3') / 0`)).toMatchObject({
      ok: false,
      error: "Can't divide by zero",
    });
  });
});
describe("conversions", () => {
  it("converts all units bidirectionally", () => {
    expect(inchesToFeet(12)).toBe(1);
    expect(feetToInches(1)).toBe(12);
    expect(inchesToMm(1)).toBe(25.4);
    expect(mmToInches(25.4)).toBe(1);
    expect(inchesToMeters(1)).toBe(0.0254);
    expect(metersToInches(0.0254)).toBe(1);
  });
});
describe("right triangles", () => {
  it.each([
    { rise: 3, run: 4 },
    { rise: 3, diagonal: 5 },
    { run: 4, diagonal: 5 },
    { rise: 3, angle: 36.86989764584402 },
    { run: 4, angle: 36.86989764584402 },
    { diagonal: 5, angle: 36.86989764584402 },
  ])("solves any pair %j", input => {
    const r = solveRightTriangle(input);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rise).toBeCloseTo(3);
      expect(r.run).toBeCloseTo(4);
      expect(r.diagonal).toBeCloseTo(5);
      expect(r.pitchIn12).toBeCloseTo(9);
      expect(r.slopePct).toBeCloseTo(75);
      expect(r.pitch).toBe("9 in 12");
    }
  });
  it("solves 45°", () => {
    const r = solveRightTriangle({ run: 12, angle: 45 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rise).toBeCloseTo(12);
      expect(r.diagonal).toBeCloseTo(Math.sqrt(288));
    }
  });
  it("solves 7/11 stair slope", () => {
    const r = solveRightTriangle({ rise: 7, run: 11 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.angle).toBeCloseTo(32.47119229);
      expect(r.pitchIn12).toBeCloseTo(84 / 11);
      expect(r.slopePct).toBeCloseTo(700 / 11);
    }
  });
  it.each([
    { rise: 3, diagonal: 3 },
    { run: 4, diagonal: 3 },
    { run: 0, rise: 3 },
    { run: -1, rise: 3 },
    { angle: 0, run: 3 },
    { angle: 90, run: 3 },
    { angle: 100, run: 3 },
    { run: NaN, rise: 3 },
    { run: 3 },
    { rise: 3, run: 4, diagonal: 6 },
  ])("rejects impossible %j", input =>
    expect(solveRightTriangle(input).ok).toBe(false)
  );
  it("accepts consistent redundant measurements", () =>
    expect(solveRightTriangle({ rise: 3, run: 4, diagonal: 5 }).ok).toBe(true));
});
