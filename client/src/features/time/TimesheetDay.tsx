import { t } from "@/lib/i18n";
import { EmptyState } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { dow, fmtDate, fmtHours } from "@/lib/format";
import { LockKeyhole, Minus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { EntryState, sum, type GridRow, type WeekData } from "./shared";

/** The day a phone opens on: today when it is in this week, otherwise the first day that is not locked. */
export function startDay(days: string[], today: string, locked: boolean[]) {
  const now = days.indexOf(today);
  if (now >= 0) return now;
  const open = locked.indexOf(false);
  return open >= 0 ? open : 0;
}

/** Hours after a tap on plus or minus: half-hour steps, kept between 0 and 24. */
export const stepHours = (hours: number, by: number) =>
  Math.min(24, Math.max(0, Math.round((hours + by) * 4) / 4));

/**
 * The weekly timesheet for a phone: one day at a time, one card per job or task, hours changed by tapping.
 * It edits the same rows as the weekly grid, so Save and Submit in the header cover the whole week either way.
 */
export function TimesheetDay({
  data,
  rows,
  today,
  lockedDays,
  busy,
  canAdd,
  onHours,
  onRemove,
  onAdd,
}: {
  data: WeekData;
  rows: GridRow[];
  today: string;
  lockedDays: boolean[];
  busy: boolean;
  canAdd: boolean;
  onHours: (key: string, day: number, hours: number) => void;
  onRemove: (key: string) => void;
  onAdd: () => void;
}) {
  const [day, setDay] = useState(() => startDay(data.days, today, lockedDays));
  const totals = data.days.map((_, i) =>
    rows.reduce((n, row) => n + row.hours[i], 0)
  );
  const locked = lockedDays[day];
  return (
    <div className="space-y-3 p-3">
      <div
        role="tablist"
        aria-label={t("Day of the week")}
        className="grid grid-cols-7 gap-1"
      >
        {data.days.map((d, i) => (
          <button
            key={d}
            type="button"
            role="tab"
            aria-selected={i === day}
            onClick={() => setDay(i)}
            className={`flex flex-col items-center rounded-md border px-0 py-1 ${
              i === day
                ? "border-primary bg-primary text-primary-foreground"
                : "border-[var(--ks-rule)] bg-[var(--ks-paper)]"
            }`}
          >
            <span className="text-xs font-medium">{dow(d)}</span>
            <span className="num text-[13px] font-semibold">
              {totals[i] ? totals[i] : "–"}
            </span>
          </button>
        ))}
      </div>
      <div className="flex items-baseline justify-between">
        <h3 className="text-base font-semibold">
          {dow(data.days[day])} {fmtDate(data.days[day])}
          {data.days[day] === today && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {t("Today")}
            </span>
          )}
        </h3>
        <span
          className={`num text-sm ${totals[day] > 24 ? "text-[var(--ks-red-strong)]" : ""}`}
        >
          {t("{done} of {cap}", {
            done: fmtHours(totals[day]),
            cap: fmtHours(data.capacity[day]),
          })}
        </span>
      </div>
      {locked && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md border border-[var(--ks-rule)] bg-[var(--ks-amber-soft)] p-3 text-sm"
        >
          <LockKeyhole className="size-4 shrink-0" />
          {t("This day is closed. Hours can no longer be changed.")}
        </p>
      )}
      {rows.map(row => {
        const job = data.projects.find(j => j.id === row.projectId);
        const task =
          data.loggableTasks.find(t => t.id === row.taskId) ??
          data.tasks.find(t => t.id === row.taskId);
        const item =
          data.loggableItems.find(i => i.id === row.wfItemId) ??
          data.items.find(i => i.id === row.wfItemId);
        const hours = row.hours[day];
        const canEdit = row.editable && !locked;
        // A read-only row with nothing on this day only adds noise.
        if (!row.editable && !hours) return null;
        const states = Array.from(new Set(row.entries[day].map(e => e.state)));
        return (
          <section
            key={row.key}
            aria-label={job?.name ?? t("Job")}
            className="rounded-[10px] border border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[15px] font-semibold">
                  {job?.code ? `${job.code} · ` : ""}
                  {job?.name ?? `Job ${row.projectId}`}
                </div>
                <div className="text-sm text-muted-foreground">
                  {task
                    ? `${task.wbs} · ${task.name}`
                    : item
                      ? `#${item.number} · ${item.title}`
                      : t("Whole job")}
                  {" · "}
                  {data.codes.find(c => c.id === row.timeCodeId)?.name ??
                    "No time code"}
                </div>
              </div>
              {row.editable && !sum(row.hours) && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${job?.name ?? "row"}`}
                  disabled={busy}
                  onClick={() => onRemove(row.key)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
            {canEdit ? (
              <div className="mt-3 flex items-center gap-3">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-12"
                  aria-label={t("Half an hour less")}
                  disabled={busy || hours <= 0}
                  onClick={() => onHours(row.key, day, stepHours(hours, -0.5))}
                >
                  <Minus className="size-5" />
                </Button>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={24}
                  step="0.25"
                  aria-label={`${job?.name ?? t("Job")}, ${dow(data.days[day])} ${t("hours")}`}
                  className="num h-12 min-w-0 flex-1 rounded-md border border-[var(--ks-rule)] bg-transparent text-center text-xl font-semibold"
                  disabled={busy}
                  value={hours || ""}
                  placeholder="0"
                  onFocus={e => e.target.select()}
                  onChange={e => {
                    const value =
                      e.target.value === "" ? 0 : Number(e.target.value);
                    if (Number.isFinite(value) && value >= 0 && value <= 24)
                      onHours(row.key, day, value);
                  }}
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="size-12"
                  aria-label={t("Half an hour more")}
                  disabled={busy || hours >= 24}
                  onClick={() => onHours(row.key, day, stepHours(hours, 0.5))}
                >
                  <Plus className="size-5" />
                </Button>
                <Button
                  variant="outline"
                  className="h-12 px-3"
                  disabled={busy || hours === 8}
                  onClick={() => onHours(row.key, day, 8)}
                >
                  8 h
                </Button>
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <span className="num text-xl font-semibold">
                  {hours ? fmtHours(hours) : "–"}
                </span>
                {row.source === "daily_report" && (
                  <Link
                    className="inline-flex items-center gap-1 text-sm text-[var(--ks-blue)]"
                    href={`/jobs/${row.projectId}/daily/${row.sourceId}`}
                  >
                    <LockKeyhole className="size-3.5" />
                    {t("From the daily report")}
                  </Link>
                )}
              </div>
            )}
            {(states.length > 0 ||
              row.entries[day].some(e => e.rejectReason)) && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {states.map(state => (
                  <EntryState key={state} state={state} />
                ))}
                {row.entries[day]
                  .filter(e => e.rejectReason)
                  .map(e => (
                    <span
                      key={e.id}
                      className="text-sm text-[var(--ks-red-strong)]"
                    >
                      {e.rejectReason}
                    </span>
                  ))}
              </div>
            )}
          </section>
        );
      })}
      {!rows.length && (
        <EmptyState
          title={t("No hours this week.")}
          body={t("Add a job or task, then tap in your hours for the day.")}
        />
      )}
      <Button
        variant="outline"
        className="h-12 w-full"
        disabled={busy || !canAdd}
        onClick={onAdd}
      >
        <Plus className="size-4" />
        {t("Add a job or task")}
      </Button>
    </div>
  );
}
