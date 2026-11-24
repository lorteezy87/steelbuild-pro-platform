/** CAMI-specific topology, transcribed from the inspected drawing set.
 * These are bounded reconstruction priors, NOT verified coordinates or a general PDF recognizer.
 * The generator labels every placement and uncorroborated value as an estimate.
 */
export const CAMI_PROFILES = [
  {
    number: 1,
    name: "Stair 1",
    prefix: "E31",
    planCount: 6,
    sheetCount: 12,
    elevation: "E3107",
    levels: [
      0,
      7.96875,
      16.5,
      24.5,
      32.5,
      40 + 0.5 / 12,
      47,
      54 + 6.5 / 12,
      61.5,
      69 + 0.5 / 12,
      76,
      83 + 6.5 / 12,
      90.5,
      98,
      105,
    ],
    risers: [14, 15, 14, 14, 13, 12, 13, 12, 13, 12, 13, 12, 13, 12],
    width: 4.5,
    separation: 4.5 + 19 / 12,
    landingDepth: 4.5,
    envelope: 154 / 12,
  },
  {
    number: 2,
    name: "Stair 2",
    prefix: "E32",
    planCount: 8,
    sheetCount: 14,
    elevation: "E3209",
    levels: [
      0,
      5 + 1.4375 / 12,
      10 + 9.75 / 12,
      16.5,
      22 + 2.5625 / 12,
      27 + 4.3125 / 12,
      32.5,
      40 + 0.5 / 12,
      47,
      54 + 6.5 / 12,
      61.5,
      69 + 0.5 / 12,
      76,
      83 + 6.5 / 12,
      90.5,
    ],
    risers: [9, 10, 10, 10, 9, 9, 13, 12, 13, 12, 13, 12, 13, 12],
    width: 4.5,
    separation: 5 + 11 / 12,
    landingDepth: 5 + 3 / 12,
    envelope: 11,
  },
  {
    number: 3,
    name: "Stair 3",
    prefix: "E33",
    planCount: 1,
    sheetCount: 8,
    elevation: "E3302",
    levels: [10.875 / 12, 6, 11 + 1.125 / 12, 16.5],
    risers: [9, 9, 9],
    width: 4.5,
    separation: 5 + 5 / 12,
    landingDepth: 6 + 1 / 12,
    envelope: 88 / 12,
  },
] as const;

export function camiSheetNumber(sheet: string) {
  return sheet.trim().toUpperCase();
}
export const CAMI_SHEETS = CAMI_PROFILES.flatMap(p => [
  `3D3${p.number}00`,
  ...Array.from(
    { length: p.sheetCount },
    (_, i) => `${p.prefix}${String(i + 1).padStart(2, "0")}`
  ),
]);
