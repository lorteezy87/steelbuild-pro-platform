import { confirmAction } from "@/components/ks/confirmAction";
import { useState } from "react";
import { loadChartSchema, demoLoadChart, type LoadChart } from "@shared/lift";
import { Text, SmallButton } from "./ui";
import { Input } from "@/components/ui/input";
import { fmtNum } from "@/lib/format";
import { parseChartTSV } from "./chartPaste";
export { parseChartTSV } from "./chartPaste";
export function ChartEditor({
  chart,
  onChange,
}: {
  chart: LoadChart;
  onChange: (c: LoadChart) => void;
}) {
  const [paste, setPaste] = useState(""),
    [error, setError] = useState("");
  const apply = (c: LoadChart) => {
    const parsed = loadChartSchema.safeParse(c);
    if (parsed.success) {
      onChange(parsed.data);
      setError("");
    } else setError(parsed.error.issues.map(i => i.message).join(" "));
  };
  const axis = (kind: "radii" | "boomLengths", index: number, n: number) => {
    const c = structuredClone(chart);
    c[kind][index] = n;
    const indices = c[kind].map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    c[kind] = indices.map(q => q.v);
    if (kind === "radii") c.capacities = indices.map(q => c.capacities[q.i]);
    else c.capacities = c.capacities.map(row => indices.map(q => row[q.i]));
    apply(c);
  };
  return (
    <div className="space-y-3">
      <Text
        label="Chart name"
        value={chart.name}
        onChange={name => onChange({ ...chart, name })}
      />
      <Text
        label="Manufacturer / source / chart page / serial"
        maxLength={300}
        value={chart.source}
        onChange={source => onChange({ ...chart, source })}
      />
      <Text
        label="Configuration (outriggers, counterweight, lifting sector, boom)"
        maxLength={300}
        value={chart.configuration}
        onChange={configuration => onChange({ ...chart, configuration })}
      />
      <label className="flex min-h-12 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={chart.demo}
          onChange={e => onChange({ ...chart, demo: e.target.checked })}
        />
        Fictional demo chart (blocks issue)
      </label>
      <p className="text-xs text-[var(--ks-muted)]">
        Input feet and gross rated pounds. Blank = not rated. Axis changes
        commit on blur; sorted with their capacities. Never interpolate. Mark
        non-demo only after replacing every value with the actual chart.
      </p>
      <div className="max-h-96 overflow-auto rounded border border-[var(--ks-rule)]">
        <table className="ks-table text-xs">
          <thead>
            <tr>
              <th>Radius ft ↓ / boom ft →</th>
              {chart.boomLengths.map((b, i) => (
                <th key={`${i}:${b}`}>
                  <Input
                    type="number"
                    aria-label={`Boom column ${i + 1} ft`}
                    className="min-h-12 w-24 num"
                    defaultValue={b}
                    onBlur={e => axis("boomLengths", i, Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="min-h-12 w-full underline"
                    disabled={chart.boomLengths.length <= 1}
                    onClick={() => {
                      const c = structuredClone(chart);
                      c.boomLengths.splice(i, 1);
                      c.capacities.forEach(row => row.splice(i, 1));
                      apply(c);
                    }}
                  >
                    Remove column
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chart.radii.map((r, i) => (
              <tr key={`${i}:${r}`}>
                <th>
                  <Input
                    type="number"
                    aria-label={`Radius row ${i + 1} ft`}
                    className="min-h-12 w-24 num"
                    defaultValue={r}
                    onBlur={e => axis("radii", i, Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="min-h-12 w-full underline"
                    disabled={chart.radii.length <= 1}
                    onClick={() => {
                      const c = structuredClone(chart);
                      c.radii.splice(i, 1);
                      c.capacities.splice(i, 1);
                      apply(c);
                    }}
                  >
                    Remove row
                  </button>
                </th>
                {chart.capacities[i].map((n, j) => (
                  <td key={j}>
                    <Input
                      aria-label={`Capacity at radius ${r} ft and boom ${chart.boomLengths[j]} ft, lb`}
                      className="min-h-12 w-24 num"
                      placeholder="Not rated"
                      type="number"
                      min={0}
                      max={10000000}
                      value={n ?? ""}
                      onChange={e => {
                        const c = structuredClone(chart);
                        c.capacities[i][j] =
                          e.target.value === ""
                            ? null
                            : Math.max(
                                0,
                                Math.min(10000000, Number(e.target.value))
                              );
                        apply(c);
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <SmallButton
          disabled={chart.radii.length >= 120}
          onClick={() =>
            apply({
              ...chart,
              radii: [...chart.radii, chart.radii.at(-1)! + 5],
              capacities: [
                ...chart.capacities,
                chart.boomLengths.map(() => null),
              ],
            })
          }
        >
          Add radius row
        </SmallButton>
        <SmallButton
          disabled={chart.boomLengths.length >= 40}
          onClick={() =>
            apply({
              ...chart,
              boomLengths: [
                ...chart.boomLengths,
                chart.boomLengths.at(-1)! + 10,
              ],
              capacities: chart.capacities.map(row => [...row, null]),
            })
          }
        >
          Add boom column
        </SmallButton>
      </div>
      <Text
        label="Paste Excel / TSV block (top-left label or blank, header boom lengths, first column radii)"
        value={paste}
        maxLength={200000}
        multiline
        onChange={setPaste}
      />
      <SmallButton
        disabled={!paste.trim()}
        onClick={() => {
          try {
            apply(parseChartTSV(paste, chart));
            setPaste("");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Invalid chart block.");
          }
        }}
      >
        Replace grid from paste
      </SmallButton>
      {error && (
        <p role="alert" className="text-sm text-[var(--ks-red)]">
          {error}
        </p>
      )}
      <Text
        label="Manufacturer chart notes (must be reviewed separately)"
        value={chart.notes}
        maxLength={2000}
        multiline
        onChange={notes => onChange({ ...chart, notes })}
      />
      <SmallButton
        onClick={async () => {
          if (
            await confirmAction({
              title: "Replace this load chart?",
              body: "The rows entered here are replaced with the fictional training chart.",
              confirmLabel: "Replace chart",
            })
          ) {
            onChange(demoLoadChart());
            setError("");
          }
        }}
      >
        Reset to demo chart
      </SmallButton>
      <p className="text-xs text-[var(--ks-muted)]">
        {fmtNum(chart.radii.length)} radii × {fmtNum(chart.boomLengths.length)}{" "}
        boom lengths. Add actual chart deductions in Crane.
      </p>
    </div>
  );
}
