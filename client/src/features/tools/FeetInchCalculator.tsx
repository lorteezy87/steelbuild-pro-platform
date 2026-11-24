import { useId, useRef } from "react";
import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import {
  evaluateLengthExpression,
  formatFeetInches,
  inchesToFeet,
  inchesToMeters,
  inchesToMm,
  type ExpressionResult,
  type LengthValue,
} from "@shared/feetInches";
import { TriangleSolver } from "./TriangleSolver";
import { toolInputClass, useToolState } from "./toolState";
type TapeEntry = LengthValue & { expression: string; id: string };
type CalcState = {
  expression: string;
  denominator: number;
  result: ExpressionResult | null;
  tape: TapeEntry[];
};
function isValue(v: unknown): v is LengthValue {
  if (!v || typeof v !== "object") return false;
  const n = v as LengthValue;
  return (
    ["length", "area", "scalar"].includes(n.kind) &&
    typeof n.value === "number" &&
    Number.isFinite(n.value)
  );
}
function isState(v: unknown): v is CalcState {
  if (!v || typeof v !== "object") return false;
  const s = v as CalcState;
  return (
    typeof s.expression === "string" &&
    s.expression.length <= 2000 &&
    [8, 16, 32, 64].includes(s.denominator) &&
    Array.isArray(s.tape) &&
    s.tape.length <= 50 &&
    s.tape.every(
      t =>
        isValue(t) &&
        typeof t.expression === "string" &&
        typeof t.id === "string"
    ) &&
    (s.result === null ||
      (!!s.result &&
        typeof s.result.ok === "boolean" &&
        (s.result.ok ? isValue(s.result) : typeof s.result.error === "string")))
  );
}
const asExpression = (r: LengthValue) =>
  r.kind === "length"
    ? `${r.value}in`
    : r.kind === "area"
      ? `(${r.value}in * 1in)`
      : String(r.value);
const resultText = (r: LengthValue, denominator: number) =>
  r.kind === "length"
    ? formatFeetInches(r.value, denominator)
    : r.kind === "area"
      ? `${fmtNum(r.value / 144, 4)} sq ft`
      : fmtNum(r.value, 6);
export function FeetInchCalculator({
  compact = false,
  storageKey = "sbp.feetInchCalc",
}: {
  compact?: boolean;
  storageKey?: string;
}) {
  const { prefs } = usePrefs();
  const [state, setState] = useToolState<CalcState>(
    storageKey,
    () => ({ expression: "", denominator: 16, result: null, tape: [] }),
    isState
  );
  const input = useRef<HTMLInputElement>(null),
    helpId = useId();
  const defaultUnit =
    prefs.formats.length === "mm"
      ? "mm"
      : prefs.formats.length === "ft"
        ? "ft"
        : "in";
  const result = state.result;
  const length = result?.ok && result.kind === "length" ? result.value : null;
  const preferred =
    length === null
      ? null
      : prefs.formats.length === "mm"
        ? `${fmtNum(inchesToMm(length), 3)} mm`
        : prefs.formats.length === "ft"
          ? `${fmtNum(inchesToFeet(length), 5)} ft`
          : formatFeetInches(length, state.denominator);
  const primary = result?.ok
    ? preferred || resultText(result, state.denominator)
    : result
      ? "Check input"
      : '0"';
  function evaluate() {
    const next = evaluateLengthExpression(state.expression, defaultUnit);
    setState(s => ({
      ...s,
      result: next,
      tape: next.ok
        ? [
            {
              kind: next.kind,
              value: next.value,
              expression: s.expression,
              id: crypto.randomUUID(),
            },
            ...s.tape,
          ].slice(0, 50)
        : s.tape,
    }));
  }
  function insert(text: string) {
    const el = input.current,
      from = el?.selectionStart ?? state.expression.length,
      to = el?.selectionEnd ?? from;
    const expression =
      state.expression.slice(0, from) + text + state.expression.slice(to);
    if (expression.length > 2000) return;
    setState(s => ({ ...s, expression }));
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(from + text.length, from + text.length);
    });
  }
  function backspace() {
    const el = input.current,
      from = el?.selectionStart ?? state.expression.length,
      to = el?.selectionEnd ?? from;
    const start = from === to ? Math.max(0, from - 1) : from;
    setState(s => ({
      ...s,
      expression: s.expression.slice(0, start) + s.expression.slice(to),
    }));
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(start, start);
    });
  }
  const keys = [
    "C",
    "⌫",
    "(",
    ")",
    "÷",
    "7",
    "8",
    "9",
    "'",
    "×",
    "4",
    "5",
    "6",
    '"',
    "−",
    "1",
    "2",
    "3",
    "/",
    "+",
    "0",
    ".",
    "-",
    "Space",
    "=",
    "ft",
    "in",
    "mm",
    "m",
    "Ans",
  ];
  return (
    <div
      className={`grid min-w-0 gap-4 text-[var(--ks-ink)] ${compact ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]"}`}
    >
      <div className="min-w-0 space-y-4">
        <Panel title="Construction calculator" bodyClassName="p-4 space-y-4">
          <div
            className="rounded-md border border-[var(--ks-rule)] bg-[var(--ks-accent-soft)] px-4 py-5"
            aria-live="polite"
            aria-atomic="true"
          >
            <p className="label-caps mb-2">
              {result?.ok
                ? result.kind === "area"
                  ? "Area"
                  : result.kind === "scalar"
                    ? "Ratio / plain number"
                    : "Length"
                : "Result"}
            </p>
            <output className="num block break-words text-[clamp(1.7rem,4vw,2.6rem)] font-semibold leading-tight">
              {primary}
            </output>
            {result && !result.ok && (
              <p
                role="alert"
                className="mt-2 text-sm text-[var(--ks-red-strong)]"
              >
                {result.error}
              </p>
            )}
            {length !== null && (
              <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                {[
                  ["Feet-inch", formatFeetInches(length, state.denominator)],
                  ["Decimal feet", `${fmtNum(inchesToFeet(length), 5)} ft`],
                  ["Inches", `${fmtNum(length, 5)} in`],
                  ["Millimeters", `${fmtNum(inchesToMm(length), 3)} mm`],
                  ["Meters", `${fmtNum(inchesToMeters(length), 5)} m`],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[var(--ks-muted)]">{label}</dt>
                    <dd className="num break-words font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {result?.ok && result.kind === "area" && (
              <p className="num mt-3 text-sm">
                {fmtNum(result.value, 4)} sq in ·{" "}
                {fmtNum(result.value / 144, 4)} sq ft
              </p>
            )}
          </div>
          <label className="block text-sm font-medium">
            Expression
            <input
              ref={input}
              className={`${toolInputClass} num mt-1`}
              aria-describedby={helpId}
              placeholder={`12' 6-3/8" + 4' 9-1/2"`}
              value={state.expression}
              maxLength={2000}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={e =>
                setState(s => ({ ...s, expression: e.target.value }))
              }
              onKeyDown={e => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  evaluate();
                }
              }}
            />
          </label>
          <div className="grid grid-cols-2 items-end gap-3">
            <label className="text-sm">
              Fraction precision
              <select
                className={`${toolInputClass} mt-1 num`}
                value={state.denominator}
                onChange={e =>
                  setState(s => ({ ...s, denominator: Number(e.target.value) }))
                }
              >
                {[8, 16, 32, 64].map(d => (
                  <option key={d} value={d}>
                    1/{d} inch
                  </option>
                ))}
              </select>
            </label>
            <Button className="min-h-12" onClick={evaluate}>
              Evaluate
            </Button>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {keys.map(key => (
              <Button
                type="button"
                key={key}
                variant={
                  key === "="
                    ? "default"
                    : ["÷", "×", "−", "+"].includes(key)
                      ? "secondary"
                      : "outline"
                }
                className={`min-h-12 px-0 ${key === "Space" ? "text-xs" : "text-base"} num`}
                aria-label={
                  key === "⌫"
                    ? "Backspace"
                    : key === "C"
                      ? "Clear calculator"
                      : key === "-"
                        ? "Fraction / feet-inch hyphen"
                        : key === "'"
                          ? "Feet mark"
                          : key === '"'
                            ? "Inches mark"
                            : key === "Ans"
                              ? "Insert last answer"
                              : key
                }
                disabled={key === "Ans" && !result?.ok}
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  if (key === "=") evaluate();
                  else if (key === "C")
                    setState(s => ({ ...s, expression: "", result: null }));
                  else if (key === "⌫") backspace();
                  else if (key === "Ans" && result?.ok)
                    insert(asExpression(result));
                  else
                    insert(
                      key === "Space"
                        ? " "
                        : ["÷", "×", "−", "+"].includes(key)
                          ? ` ${key} `
                          : key
                    );
                }}
              >
                {key}
              </Button>
            ))}
          </div>
          <p
            id={helpId}
            className="text-xs leading-relaxed text-[var(--ks-muted)]"
          >
            Unmarked numbers are scalars. Add ft, in, mm, m, ' or " for lengths.
            Compact hyphens join feet/inches or fractions; use a spaced − for
            subtraction. Feet + inches needs an inches part below 12; total
            inches may exceed 12. Enter evaluates.
          </p>
        </Panel>
        <Panel
          title="Paper tape"
          actions={
            <Button
              variant="ghost"
              className="min-h-12"
              disabled={!state.tape.length}
              onClick={() => setState(s => ({ ...s, tape: [] }))}
            >
              Clear tape
            </Button>
          }
        >
          {!state.tape.length ? (
            <p className="p-4 text-sm text-[var(--ks-muted)]">
              Results stay on this device. Tap a tape entry to reuse its exact
              result.
            </p>
          ) : (
            <ol className="max-h-80 overflow-y-auto divide-y divide-[var(--ks-rule)]">
              {state.tape.map(t => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="min-h-12 w-full px-4 py-3 text-left hover:bg-[var(--ks-selection)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]"
                    onClick={() => {
                      setState(s => ({
                        ...s,
                        expression: asExpression(t),
                        result: { ok: true, kind: t.kind, value: t.value },
                      }));
                      input.current?.focus();
                    }}
                  >
                    <span className="block break-words text-xs text-[var(--ks-muted)]">
                      {t.expression}
                    </span>
                    <span className="num mt-1 block break-words text-base font-medium">
                      {resultText(t, state.denominator)}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
      <TriangleSolver
        defaultUnit={defaultUnit}
        denominator={state.denominator}
        storageKey={`${storageKey}.triangle`}
      />
    </div>
  );
}
