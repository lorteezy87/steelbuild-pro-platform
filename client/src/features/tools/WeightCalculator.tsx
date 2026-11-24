import { useId } from "react";
import { useLocation } from "wouter";
import {
  Copy,
  Download,
  Plus,
  Trash2,
  CopyPlus,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtLength, fmtNum, fmtTons } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { parseLengthInches, type LengthUnit } from "@shared/feetInches";
import { computeWeightList, type WeightRow } from "@shared/steelWeight";
import { COMMON_STEEL_SHAPES } from "@shared/steelShapes";
import { sendLiftLoad } from "./handoff";
import { toolInputClass, useToolState } from "./toolState";
type RowInput = {
  id: string;
  qty: string;
  designation: string;
  length: string;
  override: string;
  unit: LengthUnit;
};
type WeightState = {
  rows: RowInput[];
  allowance: string;
  label: string;
  newUnit: LengthUnit;
};
const newRow = (unit: LengthUnit): RowInput => ({
  id: crypto.randomUUID(),
  qty: "1",
  designation: "",
  length: "",
  override: "",
  unit,
});
function isState(v: unknown): v is WeightState {
  if (!v || typeof v !== "object") return false;
  const s = v as WeightState;
  return (
    typeof s.allowance === "string" &&
    typeof s.label === "string" &&
    s.label.length <= 160 &&
    ["ft", "in", "mm"].includes(s.newUnit) &&
    Array.isArray(s.rows) &&
    s.rows.length <= 500 &&
    new Set(s.rows.map(r => r?.id)).size === s.rows.length &&
    s.rows.every(
      r =>
        r &&
        ["id", "qty", "designation", "length", "override"].every(
          k =>
            typeof r[k as keyof RowInput] === "string" &&
            r[k as keyof RowInput].length <= 200
        ) &&
        ["ft", "in", "mm"].includes(r.unit)
    )
  );
}
const spreadsheetText = (s: string) =>
  /^[=+\-@]/.test(s.trimStart()) ? `'${s}` : s;
export function WeightCalculator({
  onUse,
  onHandoff,
  compact = false,
  storageKey = "sbp.weightCalc",
}: {
  onUse?: (lb: number, label: string) => void;
  onHandoff?: () => void;
  compact?: boolean;
  storageKey?: string;
}) {
  const { prefs } = usePrefs();
  const [location, navigate] = useLocation(),
    datalistId = useId();
  const defaultUnit = prefs.formats.length === "mm" ? "mm" : "ft";
  const [state, setState] = useToolState<WeightState>(
    storageKey,
    () => ({
      rows: [newRow(defaultUnit)],
      allowance: "0",
      label: "Calculated steel load",
      newUnit: defaultUnit,
    }),
    isState
  );
  const result = computeWeightList(
    state.rows.map(r => ({
      qty: r.qty.trim() ? Number(r.qty) : NaN,
      designation: r.designation,
      lengthInches: parseLengthInches(r.length, r.unit) ?? NaN,
      plfOverride: r.override.trim() ? Number(r.override) : null,
    })),
    state.allowance.trim() ? Number(state.allowance) : NaN
  );
  const canUse = result.valid && result.totalLb > 0 && state.rows.length > 0;
  function update(id: string, patch: Partial<RowInput>) {
    setState(s => ({
      ...s,
      rows: s.rows.map(r => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }
  function duplicate(id: string) {
    setState(s => ({
      ...s,
      rows: s.rows
        .flatMap(r =>
          r.id === id ? [r, { ...r, id: crypto.randomUUID() }] : [r]
        )
        .slice(0, 500),
    }));
  }
  function remove(id: string) {
    setState(s => ({ ...s, rows: s.rows.filter(r => r.id !== id) }));
  }
  function exportText(separator: "," | "\t") {
    const lines: (string | number)[][] = [
      [
        "Qty",
        "Designation",
        "Length input",
        "Bare length unit",
        "Length (in)",
        "lb/ft",
        "Each (lb)",
        "Total (lb)",
        "Basis / status",
      ],
    ];
    state.rows.forEach((r, i) => {
      const calc = result.rows[i];
      lines.push([
        r.qty,
        spreadsheetText(r.designation),
        spreadsheetText(r.length),
        r.unit,
        Number.isFinite(calc.lengthInches) ? calc.lengthInches : "",
        calc.plf ?? "",
        calc.eachLb ?? "",
        calc.totalLb ?? "",
        calc.error ||
          (calc.unknown
            ? "Unknown designation"
            : r.override.trim()
              ? "Verified override"
              : (calc.shape?.basis ?? "")),
      ]);
    });
    lines.push(
      [],
      ["Known subtotal (lb)", result.subtotalLb],
      ["Connection allowance (%)", state.allowance],
      ["Connection allowance (lb)", result.allowanceLb],
      ["Total (lb)", result.totalLb],
      ["Total (US short tons)", result.tons],
      [
        "Status",
        result.valid
          ? "All rows resolved"
          : "Incomplete / invalid; known weights only",
      ]
    );
    return (
      lines
        .map(line =>
          line
            .map(v =>
              separator === ","
                ? `"${String(v).replace(/"/g, '""')}"`
                : String(v).replace(/[\t\r\n]/g, " ")
            )
            .join(separator)
        )
        .join("\r\n") + "\r\n"
    );
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(exportText("\t"));
      toast.success("Steel weights copied as TSV.");
    } catch {
      toast.error("Clipboard unavailable. Download CSV instead.");
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob(["\uFEFF", exportText(",")], { type: "text/csv;charset=utf-8;" })
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "steel-weights.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function useWeight() {
    if (!canUse) return;
    const label = state.label.trim() || "Calculated steel load";
    if (onUse) onUse(result.totalLb, label);
    else {
      sendLiftLoad({ lb: result.totalLb, label });
      onHandoff?.();
      const plannerOpen =
        location === "/tools/lift-planner" ||
        /^\/jobs\/\d+\/lifts\/\d+\/?$/.test(location);
      if (!plannerOpen) navigate("/tools/lift-planner");
    }
  }
  const rowActions = (r: RowInput, i: number) => (
    <div className="flex gap-1">
      <Button
        variant="ghost"
        className="size-12 shrink-0"
        aria-label={`Duplicate row ${i + 1}`}
        title="Duplicate row"
        disabled={state.rows.length >= 500}
        onClick={() => duplicate(r.id)}
      >
        <CopyPlus className="size-4" />
      </Button>
      <Button
        variant="ghost"
        className="size-12 shrink-0"
        aria-label={`Remove row ${i + 1}`}
        title="Remove row"
        onClick={() => remove(r.id)}
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
  const shapeInput = (r: RowInput, i: number) => (
    <input
      className={toolInputClass}
      aria-label={`Row ${i + 1} shape designation`}
      aria-invalid={result.rows[i].unknown || undefined}
      list={datalistId}
      value={r.designation}
      maxLength={80}
      placeholder="W12X26 or HSS6X6X1/4"
      autoComplete="off"
      onChange={e => update(r.id, { designation: e.target.value })}
    />
  );
  const quantityInput = (r: RowInput, i: number) => (
    <input
      className={`${toolInputClass} num`}
      aria-label={`Row ${i + 1} quantity`}
      type="number"
      inputMode="numeric"
      min="0"
      step="1"
      value={r.qty}
      onChange={e => update(r.id, { qty: e.target.value })}
    />
  );
  const lengthInput = (r: RowInput, i: number) => (
    <div>
      <input
        className={`${toolInputClass} num`}
        aria-label={`Row ${i + 1} length; bare values are ${r.unit}`}
        aria-invalid={
          (!!r.length.trim() && parseLengthInches(r.length, r.unit) === null) ||
          undefined
        }
        value={r.length}
        maxLength={80}
        placeholder={r.unit === "mm" ? "e.g. 6000 mm" : `e.g. 20' 6\"`}
        onChange={e => update(r.id, { length: e.target.value })}
      />
      <div className="mt-1 text-xs text-[var(--ks-muted)]">
        Bare = {r.unit};{" "}
        {Number.isFinite(result.rows[i].lengthInches)
          ? fmtLength(result.rows[i].lengthInches / 12)
          : "marks override unit"}
      </div>
    </div>
  );
  const overrideInput = (r: RowInput, i: number) => (
    <div>
      <input
        className={`${toolInputClass} num`}
        aria-label={`Row ${i + 1} lb per foot override; blank uses automatic value`}
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        value={r.override}
        placeholder={
          result.rows[i].shape
            ? `${fmtNum(result.rows[i].shape!.plf, 2)} auto`
            : "Override"
        }
        onChange={e => update(r.id, { override: e.target.value })}
      />
      <div className="mt-1 text-xs text-[var(--ks-muted)]">
        {r.override.trim()
          ? "Verified override"
          : result.rows[i].shape
            ? `${fmtNum(result.rows[i].shape!.plf, 2)} lb/ft · ${result.rows[i].shape!.basis}`
            : "Automatic unavailable"}
      </div>
    </div>
  );
  const status = (r: RowInput, calc: WeightRow) => (
    <div className="mt-2 text-xs leading-relaxed">
      {calc.unknown ? (
        <span className="flex items-center gap-1.5 text-[var(--ks-red-strong)]">
          <span className="size-1.5 shrink-0 rounded-full bg-current" />
          Unknown designation — enter verified lb/ft.
        </span>
      ) : !calc.shape && r.override.trim() ? (
        <span className="text-[var(--ks-muted)]">
          Unknown shape; verified override applied.
        </span>
      ) : (
        <span className="text-[var(--ks-muted)]" title={calc.shape?.note}>
          {calc.shape?.kind}
          {calc.shape?.basis === "formula" ? " · formula estimate" : ""}
          {calc.shape?.kind === "Angle" ? " · fillets ignored" : ""}
        </span>
      )}
      {calc.error && (
        <p className="mt-1 text-[var(--ks-red-strong)]">{calc.error}</p>
      )}
    </div>
  );
  return (
    <div className="min-w-0 space-y-4 text-[var(--ks-ink)]">
      <Panel title="Steel line items" bodyClassName="p-4 space-y-4">
        <p className="text-sm text-[var(--ks-muted)]">
          Qty × shape × length. Sizes and wall thickness are in inches. Enter
          lengths with ft-in, ft, in, mm, or m marks; unmarked lengths use the
          unit stated on each row.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-40 flex-1 text-sm">
            New rows: bare length unit
            <select
              className={`${toolInputClass} mt-1`}
              value={state.newUnit}
              onChange={e =>
                setState(s => ({ ...s, newUnit: e.target.value as LengthUnit }))
              }
            >
              <option value="ft">Feet (default for US lengths)</option>
              <option value="in">Inches</option>
              <option value="mm">Millimeters</option>
            </select>
          </label>
          <Button
            variant="outline"
            className="min-h-12"
            disabled={state.rows.length >= 500}
            onClick={() =>
              setState(s => ({ ...s, rows: [...s.rows, newRow(s.newUnit)] }))
            }
          >
            <Plus className="size-4" />
            Add row
          </Button>
        </div>
        <datalist id={datalistId}>
          {COMMON_STEEL_SHAPES.map(s => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {!state.rows.length && (
          <p className="py-4 text-sm text-[var(--ks-muted)]">
            No steel line items. Add a row to begin.
          </p>
        )}
        {!compact && !!state.rows.length && (
          <div className="hidden overflow-x-auto md:block">
            <table className="ks-table w-full min-w-[920px]">
              <thead>
                <tr>
                  <th>Qty</th>
                  <th>Shape designation</th>
                  <th>Length</th>
                  <th>lb/ft override</th>
                  <th>Each (lb)</th>
                  <th>Total (lb)</th>
                  <th>
                    <span className="sr-only">Row actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {state.rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="w-24 align-top">{quantityInput(r, i)}</td>
                    <td className="min-w-56 align-top">
                      {shapeInput(r, i)}
                      {status(r, result.rows[i])}
                    </td>
                    <td className="min-w-44 align-top">{lengthInput(r, i)}</td>
                    <td className="min-w-40 align-top">
                      {overrideInput(r, i)}
                    </td>
                    <td className="num right align-top">
                      {fmtNum(result.rows[i].eachLb, 2)}
                    </td>
                    <td className="num right align-top font-semibold">
                      {fmtNum(result.rows[i].totalLb, 2)}
                    </td>
                    <td className="align-top">{rowActions(r, i)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className={`space-y-3 ${compact ? "" : "md:hidden"}`}>
          {state.rows.map((r, i) => (
            <section
              key={r.id}
              aria-label={`Steel row ${i + 1}`}
              className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-surface)] p-3"
            >
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">Item {i + 1}</h3>
                {rowActions(r, i)}
              </div>
              <div className="space-y-3">
                <label className="block text-sm">
                  Shape designation{shapeInput(r, i)}
                </label>
                <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-3">
                  <label className="text-sm">Qty{quantityInput(r, i)}</label>
                  <label className="text-sm">Length{lengthInput(r, i)}</label>
                </div>
                <label className="block text-sm">
                  lb/ft override (blank = auto){overrideInput(r, i)}
                </label>
                {status(r, result.rows[i])}
                <div className="grid grid-cols-2 border-t border-[var(--ks-rule)] pt-3 text-sm">
                  <div>
                    <span className="text-[var(--ks-muted)]">Each</span>
                    <div className="num font-medium">
                      {fmtNum(result.rows[i].eachLb, 2)} lb
                    </div>
                  </div>
                  <div>
                    <span className="text-[var(--ks-muted)]">Row total</span>
                    <div className="num font-semibold">
                      {fmtNum(result.rows[i].totalLb, 2)} lb
                    </div>
                  </div>
                </div>
              </div>
            </section>
          ))}
        </div>
      </Panel>
      <div
        className={`grid gap-4 ${compact ? "grid-cols-1" : "lg:grid-cols-2"}`}
      >
        <Panel title="Load summary" bodyClassName="p-4 space-y-4">
          <label className="block text-sm">
            Connection allowance (%)
            <input
              className={`${toolInputClass} num mt-1`}
              type="number"
              inputMode="decimal"
              min="0"
              max="25"
              step="any"
              value={state.allowance}
              onChange={e =>
                setState(s => ({ ...s, allowance: e.target.value }))
              }
            />
          </label>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--ks-muted)]">Known steel subtotal</dt>
              <dd className="num">{fmtNum(result.subtotalLb, 2)} lb</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--ks-muted)]">Connections</dt>
              <dd className="num">{fmtNum(result.allowanceLb, 2)} lb</dd>
            </div>
          </dl>
          <div
            className="border-t border-[var(--ks-rule)] pt-4"
            aria-live="polite"
          >
            <div className="label-caps">
              {result.valid ? "Total load" : "Known weights only — incomplete"}
            </div>
            <div className="num mt-2 break-words text-3xl font-semibold">
              {fmtTons(result.tons)}
            </div>
            <p className="num mt-2 text-sm">
              {fmtNum(result.totalLb, 2)} lb · {fmtNum(result.tons, 4)} US short
              tons
            </p>
            {!result.valid && (
              <p className="mt-3 text-sm text-[var(--ks-red-strong)]">
                {result.unknownCount
                  ? `${result.unknownCount} unknown designation(s). `
                  : ""}
                {result.errors.length
                  ? "Fix the highlighted inputs and allowance (0–25%). "
                  : ""}
                Load transfer is disabled until every row is resolved.
              </p>
            )}
          </div>
        </Panel>
        <Panel title="Use or export" bodyClassName="p-4 space-y-4">
          <label className="block text-sm">
            Load label
            <input
              className={`${toolInputClass} mt-1`}
              maxLength={160}
              value={state.label}
              onChange={e => setState(s => ({ ...s, label: e.target.value }))}
            />
          </label>
          <Button
            className="min-h-12 w-full"
            disabled={!canUse}
            onClick={useWeight}
          >
            <ArrowRight className="size-4" />
            {onUse ? "Use this weight" : "Use as lift load"}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className="min-h-12"
              onClick={() => void copy()}
            >
              <Copy className="size-4" />
              Copy TSV
            </Button>
            <Button variant="outline" className="min-h-12" onClick={download}>
              <Download className="size-4" />
              CSV
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-[var(--ks-muted)]">
            Nominal/formula estimates, not certified shipping weights. HSS uses
            nominal wall and rounded corners; angle fillets are ignored. Confirm
            supplier weights, attachments, rigging and the actual lift load.
            Rows are saved on this device.
          </p>
        </Panel>
      </div>
    </div>
  );
}

// Named export is the foundation contract; default also supports lift embeddings.
export default WeightCalculator;
