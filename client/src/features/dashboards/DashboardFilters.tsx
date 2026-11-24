import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ks/Layout";
import {
  RANGE_PRESETS,
  resolveDashboardRange,
  type DashboardFiltersInput,
} from "@shared/dashboardWidgets";

export const dashboardSelectClass =
  "min-h-12 max-w-full rounded-sm border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-sm text-[var(--ks-ink)]";
export function DashboardFilters({
  value,
  onChange,
}: {
  value: DashboardFiltersInput;
  onChange: (value: DashboardFiltersInput) => void;
}) {
  const q = trpc.boards.pickers.useQuery(undefined, { staleTime: 60_000 });
  const { ref, today } = useRefData();
  const [from, setFrom] = useState(value.range?.from ?? today);
  const [to, setTo] = useState(value.range?.to ?? today);
  useEffect(() => {
    if (value.range?.from) setFrom(value.range.from);
    if (value.range?.to) setTo(value.range.to);
  }, [value.range?.from, value.range?.to]);
  const jobs = (q.data?.jobs ?? []).filter(
    j => !value.workspaceId || j.workspaceId === value.workspaceId
  );
  const selected = value.projectIds ?? jobs.map(j => j.id);
  const setDates = (a: string, b: string) => {
    setFrom(a);
    setTo(b);
    if (a && b && a <= b)
      onChange({ ...value, range: { preset: "custom", from: a, to: b } });
  };
  const workspaceIds = new Set((q.data?.jobs ?? []).map(j => j.workspaceId));
  return (
    <div className="flex flex-wrap items-start gap-3">
      <Field label="Workspace">
        <select
          className={dashboardSelectClass}
          aria-label="Dashboard workspace"
          value={value.workspaceId ?? ""}
          onChange={e =>
            onChange({
              ...value,
              workspaceId: e.target.value ? Number(e.target.value) : undefined,
            })
          }
        >
          <option value="">All visible workspaces</option>
          {(ref?.workspaces ?? [])
            .filter(w => workspaceIds.has(w.id))
            .map(w => (
              <option value={w.id} key={w.id}>
                {w.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Jobs" className="min-w-48">
        <details className="relative">
          <summary
            className={`${dashboardSelectClass} flex cursor-pointer items-center`}
          >
            {value.projectIds === undefined
              ? "All visible jobs"
              : `${selected.filter(id => jobs.some(j => j.id === id)).length} selected jobs`}
          </summary>
          <div className="absolute left-0 z-20 mt-1 max-h-80 w-72 max-w-[80vw] overflow-y-auto border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-2 shadow-md">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onChange({ ...value, projectIds: undefined })}
              >
                All jobs
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onChange({ ...value, projectIds: [] })}
              >
                Clear
              </Button>
            </div>
            {jobs.map(j => (
              <label
                key={j.id}
                className="flex min-h-12 cursor-pointer items-center gap-2 px-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(j.id)}
                  onChange={e =>
                    onChange({
                      ...value,
                      projectIds: e.target.checked
                        ? [...selected, j.id]
                        : selected.filter(id => id !== j.id),
                    })
                  }
                />
                {j.code ? `${j.code} · ` : ""}
                {j.name}
              </label>
            ))}
            {!jobs.length && (
              <p className="p-3 text-sm text-[var(--ks-muted)]">
                No visible jobs in this workspace.
              </p>
            )}
          </div>
        </details>
      </Field>
      <Field label="Date range">
        <select
          aria-label="Dashboard date range"
          className={dashboardSelectClass}
          value={value.range?.preset ?? "all"}
          onChange={e => {
            const preset = e.target.value as keyof typeof RANGE_PRESETS;
            if (preset === "custom") {
              const current = resolveDashboardRange(value.range, today);
              const a = current.from ?? today,
                b = current.to ?? today;
              setFrom(a);
              setTo(b);
              onChange({ ...value, range: { preset, from: a, to: b } });
            } else onChange({ ...value, range: { preset } });
          }}
        >
          {Object.entries(RANGE_PRESETS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {value.range?.preset === "custom" && (
        <>
          <Field label="From">
            <Input
              type="date"
              aria-label="Dashboard from date"
              value={from}
              onChange={e => setDates(e.target.value, to)}
              className="min-h-12"
            />
          </Field>
          <Field label="To">
            <Input
              type="date"
              aria-label="Dashboard to date"
              value={to}
              onChange={e => setDates(from, e.target.value)}
              className="min-h-12"
            />
          </Field>
          {(!from || !to || from > to) && (
            <p
              role="alert"
              className="w-full text-sm text-[var(--ks-red-strong)]"
            >
              Choose a valid start and end date. The last valid range remains
              applied.
            </p>
          )}
        </>
      )}
      <p className="w-full text-xs text-[var(--ks-muted)]">
        Filters apply to every widget. Changes are temporary unless saved as
        dashboard defaults. For logs and financial exposure, the range selects
        items by creation date; other widgets use their work / delivery /
        submission dates.
      </p>
    </div>
  );
}
