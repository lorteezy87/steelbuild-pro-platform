import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtNum, fmtPct } from "@/lib/format";
import {
  formatFeetInches,
  inchesToFeet,
  inchesToMm,
  parseLengthInches,
  solveRightTriangle,
  type LengthUnit,
} from "@shared/feetInches";
import { toolInputClass, useToolState } from "./toolState";
type Fields = {
  rise: string;
  run: string;
  diagonal: string;
  angle: string;
  unit: LengthUnit;
};
const isFields = (v: unknown): v is Fields =>
  !!v &&
  typeof v === "object" &&
  ["rise", "run", "diagonal", "angle"].every(
    k => typeof (v as Record<string, unknown>)[k] === "string"
  ) &&
  ["in", "ft", "mm"].includes(String((v as Fields).unit));
export function TriangleSolver({
  defaultUnit,
  denominator,
  storageKey = "sbp.triangleCalc",
}: {
  defaultUnit: LengthUnit;
  denominator: number;
  storageKey?: string;
}) {
  const [fields, setFields] = useToolState<Fields>(
    storageKey,
    () => ({ rise: "", run: "", diagonal: "", angle: "", unit: defaultUnit }),
    isFields
  );
  const supplied = ["rise", "run", "diagonal", "angle"].filter(k =>
    fields[k as keyof Omit<Fields, "unit">].trim()
  );
  const input = {
    rise: fields.rise.trim()
      ? parseLengthInches(fields.rise, fields.unit)
      : undefined,
    run: fields.run.trim()
      ? parseLengthInches(fields.run, fields.unit)
      : undefined,
    diagonal: fields.diagonal.trim()
      ? parseLengthInches(fields.diagonal, fields.unit)
      : undefined,
    angle: fields.angle.trim() ? Number(fields.angle) : undefined,
  };
  const invalid = ["rise", "run", "diagonal"].find(
    k => fields[k as "rise"].trim() && input[k as "rise"] === null
  );
  const result = invalid
    ? { ok: false as const, error: `Invalid ${invalid} length` }
    : solveRightTriangle(input);
  const display = (inches: number) =>
    fields.unit === "mm"
      ? `${fmtNum(inchesToMm(inches), 2)} mm`
      : fields.unit === "ft"
        ? `${fmtNum(inchesToFeet(inches), 4)} ft`
        : formatFeetInches(inches, denominator);
  return (
    <Panel title="Right triangle / slope" bodyClassName="p-4 space-y-4">
      <p className="text-sm text-[var(--ks-muted)]">
        Enter any two values. Angle is above the horizontal run; blank the other
        fields to solve a different pair.
      </p>
      <label className="block text-sm">
        Bare length unit
        <select
          className={`${toolInputClass} mt-1`}
          value={fields.unit}
          onChange={e =>
            setFields(s => ({ ...s, unit: e.target.value as LengthUnit }))
          }
        >
          <option value="in">Inches / ft-in notation</option>
          <option value="ft">Decimal feet</option>
          <option value="mm">Millimeters</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        {(["rise", "run", "diagonal", "angle"] as const).map(k => (
          <label key={k} className="block text-sm">
            <span className="capitalize">{k}</span>
            {k === "angle" ? " (degrees)" : ` (${fields.unit} if bare)`}
            <input
              className={`${toolInputClass} mt-1 num`}
              value={fields[k]}
              inputMode={k === "angle" ? "decimal" : "text"}
              placeholder={
                k === "angle"
                  ? "e.g. 45"
                  : k === "rise"
                    ? 'e.g. 7"'
                    : k === "run"
                      ? 'e.g. 11"'
                      : "Leave blank"
              }
              onChange={e => setFields(s => ({ ...s, [k]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      <svg
        viewBox="0 0 300 155"
        role="img"
        aria-label="Right triangle: vertical rise, horizontal run, diagonal, angle measured from run"
        className="mx-auto w-full max-w-80 text-[var(--ks-accent)]"
      >
        <path
          d="M50 115 L250 115 L250 25 Z"
          fill="var(--ks-accent-soft)"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M235 115 V100 H250 M80 115 A30 30 0 0 0 77 102"
          fill="none"
          stroke="currentColor"
        />
        <g fill="var(--ks-ink)" fontSize="13">
          <text x="130" y="140">
            Run
          </text>
          <text x="258" y="75">
            Rise
          </text>
          <text x="113" y="58">
            Diagonal
          </text>
          <text x="88" y="108">
            θ
          </text>
        </g>
      </svg>
      <div aria-live="polite">
        {result.ok ? (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
            {[
              ["Rise", display(result.rise)],
              ["Run", display(result.run)],
              ["Diagonal", display(result.diagonal)],
              ["Angle", `${fmtNum(result.angle, 3)}°`],
              ["Pitch", `${fmtNum(result.pitchIn12, 3)} in 12`],
              ["Slope", fmtPct(result.slopePct, 2)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[var(--ks-muted)]">{k}</dt>
                <dd className="num mt-1 font-semibold break-words">{v}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p
            className={
              supplied.length >= 2
                ? "text-sm text-[var(--ks-red-strong)]"
                : "text-sm text-[var(--ks-muted)]"
            }
          >
            {result.error}
          </p>
        )}
      </div>
      <Button
        variant="outline"
        className="min-h-12 w-full"
        onClick={() =>
          setFields(s => ({ ...s, rise: "", run: "", diagonal: "", angle: "" }))
        }
      >
        Clear triangle inputs
      </Button>
    </Panel>
  );
}
