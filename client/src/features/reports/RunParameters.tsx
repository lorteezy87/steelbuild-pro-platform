import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";
import { fmtDate } from "@/lib/format";
import { Field, ErrorState } from "@/components/ks/Layout";
import { SimpleSelect } from "@/components/ks/Controls";
import { Input } from "@/components/ui/input";
import { rangeBounds } from "@shared/filters";
import type { ReportConfig, ReportRunParams } from "./model";
export {
  paramsFromSearch,
  paramsQuery,
  reflectParams,
  runParametersReady,
} from "./parameters";

export function parameterSummary(
  params?: ReportRunParams,
  jobs?: { id: number; name: string; code: string | null }[]
): string {
  return [
    params?.projectIds?.length
      ? `Jobs: ${params.projectIds
          .map(id => {
            const job = jobs?.find(j => j.id === id);
            return job ? `${job.code ?? ""} ${job.name}`.trim() : `#${id}`;
          })
          .join(", ")}`
      : "All visible jobs",
    params?.from || params?.to
      ? `${params.from ? fmtDate(params.from) : "Any start"} – ${params.to ? fmtDate(params.to) : "Any end"}`
      : "All dates",
  ].join(" · ");
}
export function RunParameters({
  config,
  value,
  onChange,
}: {
  config: Pick<ReportConfig, "params">;
  value: ReportRunParams;
  onChange: (value: ReportRunParams) => void;
}) {
  const jobs = trpc.projects.list.useQuery(undefined, {
    enabled: !!config.params?.askJob,
  });
  const { today } = useRefData();
  const [preset, setPreset] = useState(
    value.from || value.to ? "custom" : "all"
  );
  if (!config.params?.askJob && !config.params?.askRange) return null;
  return (
    <div className="space-y-3 rounded-lg border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3">
      <p className="text-sm font-medium">Run parameters</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {config.params.askJob && (
          <Field label="Job">
            <SimpleSelect
              value={
                value.projectIds?.[0] ? String(value.projectIds[0]) : "all"
              }
              onChange={v =>
                onChange({
                  ...value,
                  projectIds: v && v !== "all" ? [Number(v)] : undefined,
                })
              }
              options={[
                { value: "all", label: "All visible jobs" },
                ...(jobs.data ?? []).map(j => ({
                  value: String(j.id),
                  label: `${j.code ?? ""} ${j.name}`.trim(),
                })),
              ]}
            />
            {jobs.error && <ErrorState error={jobs.error} />}
          </Field>
        )}
        {config.params.askRange && (
          <Field label="Date range">
            <SimpleSelect
              value={preset}
              onChange={v => {
                const p = v ?? "all";
                setPreset(p);
                const bounds = rangeBounds(p, today);
                onChange({ ...value, from: bounds?.[0], to: bounds?.[1] });
              }}
              options={{
                all: "All dates",
                this_week: "This week",
                last_week: "Last week",
                this_month: "This month",
                last_month: "Last month",
                custom: "Custom",
              }}
            />
          </Field>
        )}
        {config.params.askRange && preset === "custom" && (
          <>
            <Field label="From">
              <Input
                type="date"
                value={value.from ?? ""}
                onChange={e =>
                  onChange({ ...value, from: e.target.value || undefined })
                }
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={value.to ?? ""}
                min={value.from}
                onChange={e =>
                  onChange({ ...value, to: e.target.value || undefined })
                }
              />
            </Field>
          </>
        )}
      </div>
    </div>
  );
}
