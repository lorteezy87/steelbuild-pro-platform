import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { fmtDateTime, fmtNum, errMsg } from "@/lib/format";
import {
  Panel,
  Field,
  Loading,
  ErrorState,
  EmptyState,
} from "@/components/ks/Layout";
import {
  RecordDrawer,
  SimpleSelect,
  NumberInput,
  ConfirmButton,
} from "@/components/ks/Controls";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RunParameters } from "./RunParameters";
import {
  normalizeConfig,
  type ReportConfig,
  type ReportRunParams,
} from "./model";

type Schedule = RouterOutputs["schedules"]["list"][number]["schedule"];
export function ScheduleDialog({
  reportId,
  config,
  name,
  onClose,
  schedule,
}: {
  reportId: number;
  config: ReportConfig;
  name: string;
  onClose: () => void;
  schedule?: Schedule;
}) {
  const { ref } = useRefData();
  const utils = trpc.useUtils();
  const [frequency, setFrequency] = useState<"weekly" | "monthly">(
    schedule?.frequency === "monthly" ? "monthly" : "weekly"
  );
  const [day, setDay] = useState(
    schedule?.dayOfWeek ?? schedule?.dayOfMonth ?? 1
  );
  const [hour, setHour] = useState(schedule?.hour ?? 6);
  const [recipients, setRecipients] = useState<number[]>(
    schedule?.recipientIds ?? (ref?.me.id ? [ref.me.id] : [])
  );
  const [params, setParams] = useState<ReportRunParams>(schedule?.params ?? {});
  const [active, setActive] = useState(schedule?.isActive ?? true);
  const save = trpc.schedules.save.useMutation({
    onSuccess: () => {
      void utils.schedules.list.invalidate();
      toast.success("Report schedule saved");
      onClose();
    },
    onError: e => toast.error(errMsg(e)),
  });
  return (
    <RecordDrawer
      open
      onOpenChange={open => {
        if (!open) onClose();
      }}
      title={`Schedule: ${name}`}
      eyebrow="In-app report snapshots"
      width={560}
      footer={
        <Button
          disabled={
            !recipients.length ||
            save.isPending ||
            (!!params.from && !!params.to && params.from > params.to)
          }
          onClick={() =>
            save.mutate({
              id: schedule?.id,
              reportId,
              frequency,
              dayOfWeek: frequency === "weekly" ? day : undefined,
              dayOfMonth: frequency === "monthly" ? day : undefined,
              hour,
              recipientIds: recipients,
              params,
              isActive: active,
            })
          }
        >
          {save.isPending ? "Saving…" : "Save schedule"}
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Each recipient receives a stored result calculated with their own job
          and financial permissions. Private reports are skipped for other
          recipients; share the report first if appropriate.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Frequency">
            <SimpleSelect
              value={frequency}
              onChange={v => {
                setFrequency(v ?? "weekly");
                setDay(1);
              }}
              options={{ weekly: "Weekly", monthly: "Monthly" }}
            />
          </Field>
          <Field
            label={
              frequency === "weekly" ? "Day of week" : "Day of month (1–28)"
            }
          >
            {frequency === "weekly" ? (
              <SimpleSelect
                value={String(day)}
                onChange={v => setDay(Number(v))}
                options={{
                  "1": "Monday",
                  "2": "Tuesday",
                  "3": "Wednesday",
                  "4": "Thursday",
                  "5": "Friday",
                  "6": "Saturday",
                  "7": "Sunday",
                }}
              />
            ) : (
              <NumberInput
                value={day}
                min={1}
                step={1}
                onChange={v =>
                  setDay(Math.min(28, Math.max(1, Math.round(v ?? 1))))
                }
              />
            )}
          </Field>
          <Field
            label={`Hour (0–23) · ${ref?.org.timezone ?? "America/Phoenix"}`}
          >
            <NumberInput
              value={hour}
              min={0}
              step={1}
              onChange={v =>
                setHour(Math.min(23, Math.max(0, Math.round(v ?? 6))))
              }
            />
          </Field>
          <label className="flex min-h-12 items-center gap-2 text-sm">
            <Checkbox checked={active} onCheckedChange={v => setActive(!!v)} />
            Active
          </label>
        </div>
        <Field label="Recipients">
          <div className="max-h-60 overflow-auto rounded-md border border-[var(--ks-rule)] p-2">
            {ref?.users
              .filter(u => u.isActive && u.accessType !== "passive")
              .map(u => (
                <label
                  className="flex min-h-12 items-center gap-2 text-sm"
                  key={u.id}
                >
                  <Checkbox
                    checked={recipients.includes(u.id)}
                    onCheckedChange={v =>
                      setRecipients(ids =>
                        v ? [...ids, u.id] : ids.filter(id => id !== u.id)
                      )
                    }
                  />
                  {u.name ?? u.email ?? `User ${u.id}`}
                </label>
              ))}
          </div>
        </Field>
        <RunParameters
          config={{
            params: {
              ...config.params,
              askJob: config.source !== "bids",
              askRange: true,
            },
          }}
          value={params}
          onChange={setParams}
        />
        <p className="text-xs text-muted-foreground">
          A custom date range is fixed and repeats unchanged. Leave all dates
          selected to include the report's own relative-date filters on every
          run.
        </p>
      </div>
    </RecordDrawer>
  );
}
export function ScheduledSection({ reportId }: { reportId?: number }) {
  const q = trpc.schedules.list.useQuery(reportId ? { reportId } : undefined);
  const utils = trpc.useUtils();
  const { ref } = useRefData();
  const [editing, setEditing] = useState<Schedule | null>(null);
  const report = trpc.reports.get.useQuery(
    { id: editing?.reportId ?? 1 },
    { enabled: !!editing }
  );
  const refresh = () => utils.schedules.list.invalidate();
  const toggle = trpc.schedules.toggle.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.schedules.remove.useMutation({
    onSuccess: refresh,
    onError: e => toast.error(errMsg(e)),
  });
  return (
    <>
      <Panel title="Scheduled">
        <div className="overflow-auto">
          {q.isLoading ? (
            <Loading />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : !q.data?.length ? (
            <EmptyState
              title="No scheduled reports"
              body="Open a saved report and choose Schedule to send weekly or monthly in-app snapshots."
            />
          ) : (
            <table className="ks-table">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Frequency</th>
                  <th>Next run</th>
                  <th>Recipients</th>
                  <th>Status / last error</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {q.data.map(({ schedule: s, reportName }) => (
                  <tr key={s.id}>
                    <td>
                      <Link
                        href={`/reports/${s.reportId}`}
                        className="hover:underline"
                      >
                        {reportName}
                      </Link>
                    </td>
                    <td className="capitalize">{s.frequency}</td>
                    <td className="num whitespace-nowrap">
                      {fmtDateTime(s.nextRunAt)}
                      <div className="text-xs text-muted-foreground">
                        Org: {ref?.org.timezone ?? "America/Phoenix"}
                      </div>
                    </td>
                    <td>{fmtNum(s.recipientIds.length)}</td>
                    <td>
                      {s.isActive ? "Active" : "Paused"}
                      {s.lastError && (
                        <p className="max-w-xs text-xs text-[var(--ks-red-strong)]">
                          {s.lastError}
                        </p>
                      )}
                    </td>
                    <td>
                      <div className="flex gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditing(s)}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={toggle.isPending}
                          onClick={() =>
                            toggle.mutate({ id: s.id, isActive: !s.isActive })
                          }
                        >
                          {s.isActive ? "Pause" : "Resume"}
                        </Button>
                        <ConfirmButton
                          title="Delete this schedule?"
                          body="Existing snapshots remain available to their recipients."
                          destructive
                          onConfirm={() => remove.mutate({ id: s.id })}
                        >
                          Delete
                        </ConfirmButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
      {editing && report.data && (
        <ScheduleDialog
          key={editing.id}
          reportId={editing.reportId}
          name={report.data.name}
          config={normalizeConfig(report.data.config)}
          schedule={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {editing && report.error && <ErrorState error={report.error} />}
    </>
  );
}
export function SnapshotHistory({ reportId }: { reportId: number }) {
  const q = trpc.schedules.history.useQuery({ reportId });
  return (
    <Panel title="Snapshot history">
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : !q.data?.length ? (
        <EmptyState
          title="No snapshots yet"
          body="Your scheduled snapshots will appear here after the next run."
        />
      ) : (
        <div className="overflow-auto">
          <table className="ks-table">
            <thead>
              <tr>
                <th>Snapshot</th>
                <th>Created</th>
                <th>Matching records</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map(s => (
                <tr key={s.id}>
                  <td>
                    <Link
                      href={`/reports/snapshots/${s.id}`}
                      className="font-medium hover:underline"
                    >
                      {s.reportName}
                    </Link>
                  </td>
                  <td className="num">{fmtDateTime(s.createdAt)}</td>
                  <td className="num">{fmtNum(s.rowCount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
