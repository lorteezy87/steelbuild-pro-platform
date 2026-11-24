import React, { type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtLength, fmtNum, fmtPct, fmtTons } from "@/lib/format";
import type { LiftPlanData } from "@shared/lift";
import type { CheckLevel, LiftCheck } from "@shared/liftMath";
import { evaluatePlan } from "@shared/liftMath";
export const DISCLAIMER =
  "Planning aid only. The crane manufacturer's load chart and notes, the operator and the qualified lift director govern every lift.";
export const touch = "min-h-12";
export function Num({
  label,
  value,
  onChange,
  nullable,
  min,
  max,
  step = "any",
  disabled,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  nullable?: boolean;
  min?: number;
  max?: number;
  step?: string | number;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--ks-muted)]">
      {label}
      <Input
        aria-label={label}
        className="min-h-12 num bg-[var(--ks-paper)] text-[var(--ks-ink)]"
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        value={value ?? ""}
        onChange={e => {
          if (!e.target.value && nullable) onChange(null);
          else {
            const v = Number(e.target.value);
            if (Number.isFinite(v))
              onChange(
                Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v))
              );
          }
        }}
      />
    </label>
  );
}
export function Text({
  label,
  value,
  onChange,
  multiline,
  maxLength = 160,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--ks-muted)]">
      {label}
      {multiline ? (
        <textarea
          aria-label={label}
          className="min-h-20 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 text-sm text-[var(--ks-ink)]"
          value={value}
          maxLength={maxLength}
          onChange={e => onChange(e.target.value)}
        />
      ) : (
        <Input
          aria-label={label}
          className="min-h-12 bg-[var(--ks-paper)] text-[var(--ks-ink)]"
          value={value}
          maxLength={maxLength}
          onChange={e => onChange(e.target.value)}
        />
      )}
    </label>
  );
}
export function SelectField({
  label,
  value,
  onChange,
  children,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-[var(--ks-muted)]">
      {label}
      <select
        aria-label={label}
        className="min-h-12 min-w-0 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-2 text-sm text-[var(--ks-ink)]"
        value={value}
        onChange={e => onChange(e.target.value)}
        disabled={disabled}
      >
        {children}
      </select>
    </label>
  );
}
export function LiftStatus({
  level,
  label,
}: {
  level: CheckLevel | "draft" | "issued" | "void";
  label?: string;
}) {
  const token =
    level === "fail"
      ? "red"
      : level === "warn" || level === "draft"
        ? "amber"
        : level === "pass" || level === "issued"
          ? "green"
          : "muted";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs">
      <span
        className="size-2 rounded-full"
        style={{ background: `var(--ks-${token})` }}
      />
      {label ??
        {
          pass: "Checks passed",
          info: "Information needed",
          warn: "Review required",
          fail: "Failing checks",
          draft: "Draft",
          issued: "Issued",
          void: "Void",
        }[level]}
    </span>
  );
}
export function DemoBanner({ plan }: { plan: LiftPlanData }) {
  return plan.crane.chart.demo ? (
    <div
      role="alert"
      className="border border-[var(--ks-amber)] bg-[var(--ks-amber-soft)] p-3 text-sm text-[var(--ks-amber)]"
    >
      <strong>FICTIONAL DEMO CHART — training only.</strong> Replace it with the
      actual manufacturer chart before issuing or planning an actual lift.
    </div>
  ) : null;
}
export function Disclaimer() {
  return (
    <p className="border-t border-[var(--ks-rule)] px-3 py-3 text-xs text-[var(--ks-muted)]">
      {DISCLAIMER} Point load footprint and boom centerline only; sampled
      geometry is not a certified clearance analysis. Field verification is
      required.
    </p>
  );
}
export function ChecksList({
  checks,
  onFocus,
}: {
  checks: LiftCheck[];
  onFocus?: (id: string) => void;
}) {
  return (
    <div className="divide-y divide-[var(--ks-rule)]">
      {checks.map(c => (
        <button
          type="button"
          key={c.id}
          onClick={() => c.liftId && onFocus?.(c.liftId)}
          className="flex min-h-12 w-full flex-col gap-1 px-3 py-3 text-left hover:bg-[var(--ks-surface)]"
        >
          <span className="flex flex-wrap items-center gap-2">
            <LiftStatus level={c.level} />
            <strong className="text-sm">{c.title}</strong>
          </span>
          <span className="text-xs text-[var(--ks-muted)]">{c.detail}</span>
        </button>
      ))}
    </div>
  );
}
export function LiftSummary({
  plan,
  result = evaluatePlan(plan),
  onFocus,
  print,
}: {
  plan: LiftPlanData;
  result?: ReturnType<typeof evaluatePlan>;
  onFocus?: (id: string) => void;
  print?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={print ? "ks-print-table" : "ks-table w-full text-xs"}>
        <thead>
          <tr>
            {[
              "Lift",
              "Total load",
              "Pick / set radius",
              "Governing radius",
              "Boom / angle",
              "Gross capacity",
              "% chart",
              "Status",
            ].map(h => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {plan.lifts.map((l, i) => {
            const r = result.lifts[i],
              g = r.governing,
              selected = result.governingLift?.liftId === l.id;
            return (
              <tr
                key={l.id}
                className={selected ? "bg-[var(--ks-accent-soft)]" : ""}
              >
                <td>
                  <button
                    className={
                      print
                        ? "font-semibold"
                        : "min-h-12 text-left font-medium underline"
                    }
                    onClick={() => onFocus?.(l.id)}
                  >
                    {l.name}
                    {selected && (
                      <span className="block text-[10px]">Governing lift</span>
                    )}
                  </button>
                </td>
                <td className="num">{fmtTons(r.totalLb / 2000)}</td>
                <td className="num">
                  {fmtLength(r.samples[0]?.radius)} /{" "}
                  {fmtLength(r.samples.at(-1)?.radius)}
                </td>
                <td className="num">{fmtLength(g?.radius)}</td>
                <td className="num">
                  {fmtLength(l.boomLength ?? plan.crane.boomLength)} /{" "}
                  {fmtNum(g?.theta, 1)}°
                </td>
                <td className="num">
                  {g?.capacity.grossLb == null
                    ? "Not rated"
                    : fmtTons(g.capacity.grossLb / 2000)}
                </td>
                <td className="num">{fmtPct(g?.pct, 1)}</td>
                <td>
                  <LiftStatus level={r.level} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!plan.lifts.length && (
        <p className="p-4 text-sm text-[var(--ks-muted)]">
          No lifts. Add a lift to begin.
        </p>
      )}
    </div>
  );
}
export function SmallButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-12"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
