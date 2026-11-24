/** ASME B36.10 nominal dimensions, inches. STD ≠ Sch 40 at NPS12;
 * XS ≠ Sch80 above NPS8. NPS3-1/2 XXS is not listed, so is intentionally null.
 * Checked 2026-11-08 against:
 * https://www.engineeringtoolbox.com/steel-pipes-dimensions-d_43.html
 * https://www.flangeboltchart.com/pipe/schedule/asme-b36-10m
 * Latter table includes NPS10/12 XXS (1.000 wall).
 */
export type PipeSize = {
  nps: number;
  od: number;
  STD: number;
  XS: number;
  XXS: number | null;
};
export const PIPE_SIZES: readonly PipeSize[] = [
  { nps: 0.5, od: 0.84, STD: 0.109, XS: 0.147, XXS: 0.294 },
  { nps: 0.75, od: 1.05, STD: 0.113, XS: 0.154, XXS: 0.308 },
  { nps: 1, od: 1.315, STD: 0.133, XS: 0.179, XXS: 0.358 },
  { nps: 1.25, od: 1.66, STD: 0.14, XS: 0.191, XXS: 0.382 },
  { nps: 1.5, od: 1.9, STD: 0.145, XS: 0.2, XXS: 0.4 },
  { nps: 2, od: 2.375, STD: 0.154, XS: 0.218, XXS: 0.436 },
  { nps: 2.5, od: 2.875, STD: 0.203, XS: 0.276, XXS: 0.552 },
  { nps: 3, od: 3.5, STD: 0.216, XS: 0.3, XXS: 0.6 },
  { nps: 3.5, od: 4.0, STD: 0.226, XS: 0.318, XXS: null },
  { nps: 4, od: 4.5, STD: 0.237, XS: 0.337, XXS: 0.674 },
  { nps: 5, od: 5.563, STD: 0.258, XS: 0.375, XXS: 0.75 },
  { nps: 6, od: 6.625, STD: 0.28, XS: 0.432, XXS: 0.864 },
  { nps: 8, od: 8.625, STD: 0.322, XS: 0.5, XXS: 0.875 },
  { nps: 10, od: 10.75, STD: 0.365, XS: 0.5, XXS: 1.0 },
  { nps: 12, od: 12.75, STD: 0.375, XS: 0.5, XXS: 1.0 },
];
export const COMMON_STEEL_SHAPES = [
  "W8X10",
  "W10X22",
  "W12X26",
  "W12X40",
  "W14X30",
  "W18X35",
  "W24X76",
  "S10X25.4",
  "M6X4.4",
  "HP10X42",
  "C10X15.3",
  "MC12X31",
  "WT6X13",
  "MT4X3.25",
  "ST5X12.7",
  "L3X3X1/4",
  "L3-1/2X3X1/4",
  "L4X4X1/2",
  "HSS3X3X3/16",
  "HSS4X4X1/4",
  "HSS6X6X1/4",
  "HSS8X4X3/8",
  "HSS6.625X0.280",
  "PIPE2STD",
  "PIPE3XS",
  "PIPE4STD",
  "PIPE6STD",
  "PIPE8STD",
  "PIPE2XXS",
  "PL1/2X8",
  "RB1",
  "ROD1",
  "SQ1",
  "FB1/4X3",
  "BAR1/4X3",
] as const;
