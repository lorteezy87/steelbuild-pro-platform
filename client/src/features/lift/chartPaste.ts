import { loadChartSchema, type LoadChart } from "@shared/lift";
/** Preserve the empty top-left header and trailing blank capacity cells from Excel. */
export function parseChartTSV(text: string, base: LoadChart): LoadChart {
  const lines = text.replace(/\r/g, "").split("\n");
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1)!.trim()) lines.pop();
  const rows = lines.map(line => line.split("\t").map(s => s.trim()));
  if (rows.length < 2 || rows[0].length < 2)
    throw new Error(
      "Paste a tab-separated block: top-left cell is a label or blank, first row boom lengths, first column radii."
    );
  const number = (s: string) => {
    const n = Number(s?.replace(/,/g, ""));
    if (!s || !Number.isFinite(n))
      throw new Error("Use numeric feet / pounds, no units in the cells.");
    return n;
  };
  return loadChartSchema.parse({
    ...base,
    boomLengths: rows[0].slice(1).map(number),
    radii: rows.slice(1).map(row => number(row[0])),
    capacities: rows
      .slice(1)
      .map(row =>
        row
          .slice(1)
          .map(s => (s === "" || s === "-" || s === "—" ? null : number(s)))
      ),
  });
}
