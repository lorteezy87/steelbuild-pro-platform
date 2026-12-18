import { t } from "@/lib/i18n";
import {
  ConfirmButton,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import { EmptyState, Field, Kpi, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addDays, dow, errMsg, fmtDate, fmtHours } from "@/lib/format";
import { useIsMobile } from "@/hooks/useMobile";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { TimesheetDay } from "./TimesheetDay";
import { LockKeyhole, Plus, Save, Send, Trash2 } from "lucide-react";
import { Fragment, useEffect, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import {
  EntryState,
  gridRows,
  sum,
  type GridRow,
  type WeekData,
} from "./shared";
import { builtInView, sortRows, VIEW_COLUMNS } from "@shared/views";
import { SavedViewsBar } from "@/features/views/SavedViewsBar";
import type { SavedViewsController } from "@/features/views/useSavedViews";
import {
  groupedOrder,
  ViewCells,
  ViewGroupHeader,
} from "@/features/views/ViewTable";

export function TimesheetEditor({
  data,
  start,
  onDirty,
  onBusy,
  view,
}: {
  data: WeekData;
  start: string;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  view?: SavedViewsController;
}) {
  const utils = trpc.useUtils();
  const [rows, setRows] = useState(() => gridRows(data));
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  // Phones get one day at a time with tap targets; the weekly grid needs a wide screen and a keyboard.
  const phone = useIsMobile();
  const { today } = useRefData();
  const save = trpc.time.saveWeek.useMutation();
  const submit = trpc.time.submitWeek.useMutation();
  const lockedDays = data.days.map(
    day => !!data.timeLockedThrough && day <= data.timeLockedThrough
  );
  const allDaysLocked = lockedDays.every(Boolean);
  const lockedUnsubmitted = data.entries.some(
    entry =>
      !!data.timeLockedThrough &&
      entry.entryDate <= data.timeLockedThrough &&
      entry.source === "timesheet" &&
      ["saved", "rejected"].includes(entry.state)
  );
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);
  const totals = data.days.map((_, i) =>
    rows.reduce((n, row) => n + row.hours[i], 0)
  );
  const total = sum(totals),
    capacity = sum(data.capacity);
  const valid =
    rows.filter(row => row.editable).length <= 60 &&
    totals.every(hours => Number.isFinite(hours) && hours <= 24 && hours >= 0);
  const editableHours = rows
    .filter(row => row.editable)
    .reduce((n, row) => n + sum(row.hours), 0);
  const canAdd = !allDaysLocked && rows.filter(r => r.editable).length < 60;
  const config = view?.config ?? builtInView("timesheet");
  const columnIds = VIEW_COLUMNS.timesheet.map(c => c.id);
  const dayIds = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const visibleDays = config.columns
    .filter(id => dayIds.includes(id))
    .map(id => dayIds.indexOf(id));
  const value = (row: GridRow, field: string) =>
    field === "job"
      ? (data.projects.find(j => j.id === row.projectId)?.name ??
        `Job ${row.projectId}`)
      : field === "timeCode"
        ? (data.codes.find(c => c.id === row.timeCodeId)?.name ?? t("Uncoded"))
        : field === "total"
          ? sum(row.hours)
          : (row as unknown as Record<string, unknown>)[field];
  // This is a presentation-only projection. Save/submit and capacity always use ALL rows.
  const shownRows = groupedOrder(
    sortRows(
      rows.filter(
        r =>
          config.filters.jobFilter === "all" ||
          config.filters.jobFilter == null ||
          String(r.projectId) === config.filters.jobFilter
      ),
      config.sort,
      value
    ),
    config,
    value
  );
  function update(next: GridRow[]) {
    setRows(next);
    setDirty(true);
  }
  async function persist(submitWeek: boolean) {
    if (!valid || busy) return;
    setBusy(true);
    try {
      if (dirty)
        await save.mutateAsync({
          weekStart: start,
          rows: rows
            .filter(row => row.editable)
            .map(row => ({
              projectId: row.projectId,
              taskId: row.taskId,
              wfItemId: row.wfItemId,
              timeCodeId: row.timeCodeId,
              notes: row.notes || null,
              hours: row.hours,
            })),
        });
      if (submitWeek) await submit.mutateAsync({ weekStart: start });
      setDirty(false);
      onDirty(false);
      toast.success(submitWeek ? t("Week submitted.") : t("Timesheet saved."));
      await Promise.all([
        utils.time.week.invalidate({ weekStart: start }),
        utils.ref.badges.invalidate(),
        utils.financials.summary.invalidate(),
        utils.projects.get.invalidate(),
        utils.dashboard.portfolio.invalidate(),
      ]);
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  function keyboard(
    event: KeyboardEvent<HTMLInputElement>,
    row: number,
    day: number
  ) {
    let nextRow = row,
      nextDay = visibleDays.indexOf(day);
    if (event.key === "Enter" || (event.key === "ArrowRight" && event.altKey))
      nextDay++;
    else if (event.key === "ArrowLeft" && event.altKey) nextDay--;
    else if (event.key === "ArrowDown" && event.altKey) nextRow++;
    else if (event.key === "ArrowUp" && event.altKey) nextRow--;
    else return;
    event.preventDefault();
    if (nextDay >= visibleDays.length) {
      nextDay = 0;
      nextRow++;
    }
    if (nextDay < 0) {
      nextDay = visibleDays.length - 1;
      nextRow--;
    }
    const input = document.getElementById(
      `hours-${nextRow}-${visibleDays[nextDay]}`
    ) as HTMLInputElement | null;
    input?.focus();
    input?.select();
  }
  return (
    <div className="space-y-4 p-3 md:p-6">
      {data.timeLockedThrough && (
        <div
          role="status"
          className="flex items-start gap-2 border border-[var(--ks-rule)] bg-[var(--ks-amber-soft)] p-3 text-xs"
        >
          <LockKeyhole className="mt-0.5 size-3.5 shrink-0" />
          <div>
            Time locked through{" "}
            <span className="num font-semibold">
              {fmtDate(data.timeLockedThrough)}
            </span>
            . Closed-period cells are read-only. Invoicing remains available.
            {lockedUnsubmitted && (
              <div className="mt-1">
                {t(
                  "This week contains unsubmitted locked time. An admin must unlock the period before the week can be submitted."
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Kpi
          label={t("Week total")}
          value={fmtHours(total)}
          sub={`${fmtDate(start)} – ${fmtDate(addDays(start, 6))}`}
          tone={total > capacity ? "amber" : "gray"}
        />
        <Kpi
          label={t("Calendar capacity")}
          value={fmtHours(capacity)}
          sub={t("Includes working-day exceptions and holidays")}
        />
        <Kpi
          label={t("Remaining capacity")}
          value={fmtHours(capacity - total)}
          tone={total > capacity ? "amber" : "green"}
          sub={dirty ? t("Unsaved changes") : t("All changes saved")}
        />
      </div>
      <Panel
        title={phone ? t("Hours by day") : t("Weekly entry grid")}
        actions={
          <>
            {!phone && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !canAdd}
                onClick={() => setAdding(true)}
              >
                <Plus className="size-3.5" />
                {t("Add row")}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!dirty || !valid || busy}
              onClick={() => persist(false)}
            >
              <Save className="size-3.5" />
              {t("Save")}
            </Button>
            <ConfirmButton
              title={t("Submit this week?")}
              body={t(
                "Saved time will be sent for approval and locked until an approver returns it."
              )}
              confirmLabel={t("Submit week")}
              variant="default"
              disabled={
                !valid || busy || lockedUnsubmitted || editableHours <= 0
              }
              onConfirm={() => persist(true)}
            >
              <Send className="size-3.5" />
              {t("Submit week")}
            </ConfirmButton>
          </>
        }
      >
        {!valid && (
          <div
            role="alert"
            className="border-b bg-[var(--ks-red-soft)] p-3 text-[var(--ks-red-strong)]"
          >
            {t(
              "Each day must total 24 hours or less. Maximum 60 editable rows."
            )}
          </div>
        )}
        {phone ? (
          <TimesheetDay
            data={data}
            rows={rows}
            today={today}
            lockedDays={lockedDays}
            busy={busy}
            canAdd={canAdd}
            onAdd={() => setAdding(true)}
            onRemove={key => update(rows.filter(r => r.key !== key))}
            onHours={(key, day, hours) =>
              update(
                rows.map(r =>
                  r.key === key
                    ? {
                        ...r,
                        hours: r.hours.map((h, i) => (i === day ? hours : h)),
                      }
                    : r
                )
              )
            }
          />
        ) : (
          <>
            {view && (
              <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ks-rule)] p-3">
                <div className="w-64">
                  <SimpleSelect
                    value={String(config.filters.jobFilter ?? "all")}
                    onChange={v => view.setFilters({ jobFilter: v ?? "all" })}
                    options={[
                      { value: "all", label: t("All jobs") },
                      ...data.projects.map(j => ({
                        value: String(j.id),
                        label: `${j.code ?? ""} · ${j.name}`,
                      })),
                    ]}
                    size="sm"
                    disabled={busy}
                  />
                </div>
                <SavedViewsBar view={view} disabled={busy} />
                <span className="text-xs text-muted-foreground">
                  {shownRows.length} of {rows.length} rows · Totals, Save and
                  Submit always include the whole week.
                </span>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="ks-table min-w-[1050px]">
                <thead>
                  <tr>
                    <ViewCells
                      ids={columnIds}
                      columns={config.columns}
                      view={view}
                      sortable
                    >
                      <th className="min-w-64">{t("Job / task / log item")}</th>
                      <th>{t("Time code")}</th>
                      {data.days.map(day => (
                        <th key={day} className="right min-w-24">
                          {dow(day)}
                          <div className="num text-xs">{fmtDate(day)}</div>
                          {!!data.timeLockedThrough &&
                            day <= data.timeLockedThrough && (
                              <span className="text-xs">{t("Locked")}</span>
                            )}
                        </th>
                      ))}
                      <th className="right">{t("Total")}</th>
                    </ViewCells>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map((row, ri) => {
                    const job = data.projects.find(
                      job => job.id === row.projectId
                    );
                    const task =
                      data.loggableTasks.find(task => task.id === row.taskId) ??
                      data.tasks.find(task => task.id === row.taskId);
                    const item =
                      data.loggableItems.find(
                        item => item.id === row.wfItemId
                      ) ?? data.items.find(item => item.id === row.wfItemId);
                    return (
                      <Fragment key={row.key}>
                        <ViewGroupHeader
                          rows={shownRows}
                          index={ri}
                          groupBy={config.groupBy}
                          get={value}
                          colSpan={config.columns.length + 1}
                        />
                        <tr key={row.key}>
                          <ViewCells ids={columnIds} columns={config.columns}>
                            <td>
                              <div className="font-semibold">
                                {job?.code ? `${job.code} · ` : ""}
                                {job?.name ?? `Job ${row.projectId}`}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {task
                                  ? `${task.wbs} · ${task.name}`
                                  : item
                                    ? `#${item.number} · ${item.title}`
                                    : t("Job-level time")}
                              </div>
                              {row.source === "daily_report" ? (
                                <Link
                                  className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--ks-blue)]"
                                  href={`/jobs/${row.projectId}/daily/${row.sourceId}`}
                                >
                                  <LockKeyhole className="size-3" />
                                  {t("Daily report · read-only")}
                                </Link>
                              ) : row.editable ? (
                                <Input
                                  className="mt-1 h-6 border-0 bg-transparent px-0 text-xs"
                                  aria-label={t("Row notes")}
                                  maxLength={500}
                                  placeholder={t("Notes (optional)")}
                                  disabled={busy}
                                  value={row.notes}
                                  onChange={e =>
                                    update(
                                      rows.map(r =>
                                        r.key === row.key
                                          ? { ...r, notes: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  {t("Locked")}
                                </span>
                              )}
                            </td>
                            <td>
                              {data.codes.find(
                                code => code.id === row.timeCodeId
                              )?.name ?? t("Uncoded")}
                            </td>
                            {row.hours.map((hours, di) => (
                              <td
                                key={di}
                                className={`right align-top ${lockedDays[di] ? "bg-[var(--ks-gray-soft)]" : ""}`}
                              >
                                {row.editable && !lockedDays[di] ? (
                                  <Input
                                    id={`hours-${ri}-${di}`}
                                    type="number"
                                    inputMode="decimal"
                                    min={0}
                                    max={24}
                                    step="0.25"
                                    className="num h-8 w-20 text-right"
                                    aria-label={`${job?.name ?? t("Job")}, ${dow(data.days[di])} ${t("hours")}`}
                                    disabled={busy}
                                    value={hours || ""}
                                    onFocus={e => e.target.select()}
                                    onKeyDown={e => keyboard(e, ri, di)}
                                    onChange={e => {
                                      const value =
                                        e.target.value === ""
                                          ? 0
                                          : Number(e.target.value);
                                      if (
                                        Number.isFinite(value) &&
                                        value >= 0 &&
                                        value <= 24
                                      )
                                        update(
                                          rows.map(r =>
                                            r.key === row.key
                                              ? {
                                                  ...r,
                                                  hours: r.hours.map((h, i) =>
                                                    i === di ? value : h
                                                  ),
                                                }
                                              : r
                                          )
                                        );
                                    }}
                                  />
                                ) : (
                                  <span className="num inline-block py-1.5">
                                    {hours ? fmtHours(hours) : "—"}
                                  </span>
                                )}
                                <div className="mt-1 flex flex-col items-end gap-1">
                                  {Array.from(
                                    new Set(
                                      row.entries[di].map(entry => entry.state)
                                    )
                                  ).map(state => (
                                    <EntryState key={state} state={state} />
                                  ))}
                                  {row.entries[di]
                                    .filter(entry => entry.rejectReason)
                                    .map(entry => (
                                      <span
                                        key={entry.id}
                                        className="max-w-24 text-left text-xs text-[var(--ks-red-strong)]"
                                      >
                                        {entry.rejectReason}
                                      </span>
                                    ))}
                                </div>
                              </td>
                            ))}
                            <td className="right num font-semibold">
                              {fmtHours(sum(row.hours))}
                            </td>
                          </ViewCells>
                          <td>
                            {row.editable && (
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t("Remove row")}
                                disabled={busy}
                                onClick={() =>
                                  update(rows.filter(r => r.key !== row.key))
                                }
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-[var(--ks-bone)]">
                    <ViewCells ids={columnIds} columns={config.columns}>
                      <td className="font-semibold">
                        {t("Day totals / capacity")}
                      </td>
                      <td />
                      {totals.map((hours, i) => (
                        <td key={i} className="right num">
                          <div
                            className={
                              hours > 24 ? "text-[var(--ks-red-strong)]" : ""
                            }
                          >
                            {fmtHours(hours)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            / {fmtHours(data.capacity[i])}
                          </div>
                        </td>
                      ))}
                      <td className="right num font-semibold">
                        {fmtHours(total)}
                      </td>
                    </ViewCells>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            {!rows.length && (
              <EmptyState
                title={t("No hours in this week.")}
                body={t(
                  "Add a job, task or log item, then enter daily ST or OT hours."
                )}
              />
            )}
          </>
        )}
      </Panel>
      {phone ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "Hours from an approved daily report are already counted. Do not enter them again."
          )}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <Pill>{t("Entry")}</Pill>
          {t(
            "Tab moves between cells. Enter moves to the next day. Alt + arrow keys move through the grid. Field-report hours are already posted; do not enter them again."
          )}
        </div>
      )}
      {adding && (
        <AddTimeRow
          data={data}
          onClose={() => setAdding(false)}
          onAdd={row => {
            const existing = rows.find(
              r =>
                r.editable &&
                r.projectId === row.projectId &&
                r.taskId === row.taskId &&
                r.wfItemId === row.wfItemId &&
                r.timeCodeId === row.timeCodeId
            );
            if (existing) {
              toast.info(t("This row already exists."));
              return;
            }
            update([...rows, row]);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}
function AddTimeRow({
  data,
  onAdd,
  onClose,
}: {
  data: WeekData;
  onAdd: (row: GridRow) => void;
  onClose: () => void;
}) {
  const [project, setProject] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>("job");
  const [code, setCode] = useState<string | null>(
    data.codes[0] ? String(data.codes[0].id) : null
  );
  const tasks = data.loggableTasks.filter(
    task => task.projectId === Number(project)
  );
  const items = data.loggableItems.filter(
    item => item.projectId === Number(project)
  );
  return (
    <RecordDrawer
      open
      onOpenChange={o => !o && onClose()}
      title={t("Add timesheet row")}
      eyebrow="Loggable work"
      width={520}
      footer={
        <Button
          disabled={!project || !target}
          onClick={() =>
            onAdd({
              key: `new:${crypto.randomUUID()}`,
              projectId: Number(project),
              taskId: target?.startsWith("task:")
                ? Number(target.slice(5))
                : null,
              wfItemId: target?.startsWith("item:")
                ? Number(target.slice(5))
                : null,
              timeCodeId: code ? Number(code) : null,
              editable: true,
              source: "timesheet",
              sourceId: null,
              notes: "",
              hours: Array(7).fill(0),
              entries: Array.from({ length: 7 }, () => []),
            })
          }
        >
          {t("Add row")}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label={t("Job")}>
          <SimpleSelect
            value={project}
            onChange={value => {
              setProject(value);
              setTarget("job");
            }}
            options={data.projects.map(job => ({
              value: String(job.id),
              label: `${job.code ?? ""} · ${job.name}`,
            }))}
          />
        </Field>
        <Field label={t("Task or log item")}>
          <SimpleSelect
            value={target}
            onChange={setTarget}
            disabled={!project}
            options={[
              { value: "job", label: t("Job-level time") },
              ...tasks.map(task => ({
                value: `task:${task.id}`,
                label: `${task.wbs} · ${task.name}`,
              })),
              ...items.map(item => ({
                value: `item:${item.id}`,
                label: `${item.prefix}-${String(item.number).padStart(3, "0")} · ${item.title}`,
              })),
            ]}
          />
        </Field>
        <Field label={t("Time code")}>
          <SimpleSelect
            value={code}
            onChange={setCode}
            allowNone
            options={data.codes.map(code => ({
              value: String(code.id),
              label: `${code.name} · ${code.multiplier}×`,
            }))}
          />
        </Field>
      </div>
    </RecordDrawer>
  );
}
