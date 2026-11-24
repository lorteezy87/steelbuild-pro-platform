import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import {
  ConfirmButton,
  DateInput,
  RecordDrawer,
  SimpleSelect,
} from "@/components/ks/Controls";
import { ErrorState, Field, Loading } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg, fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import type { RouterOutputs } from "@/lib/ref";
import {
  BOOKING_STATUS_LABELS,
  isPlainDay,
  type BookingStatus,
} from "@shared/equipmentCal";
import { useRefData } from "@/lib/ref";
import {
  CHARGE_BASES,
  rentalDays,
  isRentalBasis,
  rentalCharge,
  type ChargeBasis,
} from "@shared/equipmentPricing";
import {
  BookingHours,
  BookingStatusPill,
  type CalendarBooking,
  type EquipmentCalendar,
} from "./BookingDetails";
type Draft = {
  equipmentId: number | null;
  projectId: number | null;
  taskId: number | null;
  startDate: string;
  endDate: string;
  status: BookingStatus;
  operator: string;
  notes: string;
};
export function BookingDrawer({
  data,
  booking,
  initialUnit,
  initialDay,
  onClose,
  onChanged,
}: {
  data: EquipmentCalendar;
  booking: CalendarBooking | null;
  initialUnit?: number;
  initialDay: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const editable = booking
    ? booking.canEdit
    : data.jobs.some(job => job.canEdit);
  const jobs = data.jobs.filter(job => job.canEdit);
  const [draft, setDraft] = useState<Draft>({
    equipmentId:
      booking?.equipmentId ?? initialUnit ?? data.units[0]?.id ?? null,
    projectId: booking?.projectId ?? jobs[0]?.id ?? null,
    taskId: booking?.taskId ?? null,
    startDate: booking?.startDate ?? initialDay,
    endDate: booking?.endDate ?? initialDay,
    status: (booking?.status as BookingStatus) ?? "planned",
    operator: booking?.operator ?? "",
    notes: booking?.notes ?? "",
  });
  const [conflicts, setConflicts] = useState<
    RouterOutputs["equipmentCal"]["save"]["conflicts"]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const change = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft(previous => ({
      ...previous,
      [key]: value,
      ...(key === "projectId" ? { taskId: null } : {}),
    }));
    setConflicts([]);
    setError(null);
  };
  const tasks = trpc.equipmentCal.tasks.useQuery(
    { projectId: draft.projectId ?? 1 },
    { enabled: !!draft.projectId && !booking?.hiddenJob }
  );
  const save = trpc.equipmentCal.save.useMutation({
    onSuccess: result => {
      if (!result.saved) {
        setConflicts(result.conflicts);
        return;
      }
      toast.success("Equipment booking saved.");
      onChanged();
      onClose();
    },
    onError: e => {
      setError(errMsg(e));
      if (e.data?.code === "CONFLICT") onChanged();
    },
  });
  const remove = trpc.equipmentCal.remove.useMutation({
    onSuccess: () => {
      toast.success("Equipment booking deleted.");
      onChanged();
      onClose();
    },
    onError: e => {
      setError(errMsg(e));
      if (e.data?.code === "CONFLICT") onChanged();
    },
  });
  const valid =
    !!draft.equipmentId &&
    !!draft.projectId &&
    isPlainDay(draft.startDate) &&
    isPlainDay(draft.endDate) &&
    draft.startDate <= draft.endDate;
  const busy = save.isPending || remove.isPending;
  const submit = (acknowledgeConflicts = false) => {
    if (!valid || !draft.equipmentId || !draft.projectId) return;
    setError(null);
    save.mutate({
      ...draft,
      equipmentId: draft.equipmentId,
      projectId: draft.projectId,
      id: booking?.id,
      expectedUpdatedAt: booking?.updatedAt ?? undefined,
      acknowledgeConflicts,
    });
  };
  return (
    <RecordDrawer
      open
      onOpenChange={open => {
        if (!open && !busy) onClose();
      }}
      eyebrow="Equipment calendar"
      title={booking ? booking.jobLabel : "New equipment booking"}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {editable && booking?.updatedAt && (
            <ConfirmButton
              destructive
              title="Delete this equipment booking?"
              body="This removes the reservation, not equipment hours on daily reports."
              confirmLabel="Delete booking"
              disabled={busy}
              onConfirm={() =>
                remove.mutate({
                  id: booking.id,
                  expectedUpdatedAt: booking.updatedAt!,
                })
              }
            >
              Delete booking
            </ConfirmButton>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Close
            </Button>
            {editable &&
              (conflicts.length ? (
                <ConfirmButton
                  title="Save this double booking anyway?"
                  body="This unit is already committed during these dates. You are explicitly acknowledging the listed conflicts. The server will check the latest bookings again."
                  confirmLabel="Save anyway"
                  disabled={!valid || busy}
                  onConfirm={() => submit(true)}
                >
                  Save anyway
                </ConfirmButton>
              ) : (
                <Button disabled={!valid || busy} onClick={() => submit(false)}>
                  {save.isPending ? "Checking…" : "Save booking"}
                </Button>
              ))}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {error && <ErrorState className="m-0" error={{ message: error }} />}
        {booking?.hiddenJob ? (
          <p className="text-[var(--ks-muted)]">
            Booked — other job. Job details are restricted.
          </p>
        ) : editable ? (
          <fieldset disabled={busy} className="space-y-4">
            <Field label="Equipment unit">
              <SimpleSelect
                value={draft.equipmentId ? String(draft.equipmentId) : null}
                onChange={value =>
                  change("equipmentId", value ? Number(value) : null)
                }
                options={data.units.map(unit => ({
                  value: String(unit.id),
                  label: `${unit.name} · ${unit.capacity ?? unit.type}`,
                }))}
              />
            </Field>
            <Field label="Job">
              <SimpleSelect
                value={draft.projectId ? String(draft.projectId) : null}
                onChange={value =>
                  change("projectId", value ? Number(value) : null)
                }
                options={jobs.map(job => ({
                  value: String(job.id),
                  label: [job.code, job.name].filter(Boolean).join(" · "),
                }))}
              />
            </Field>
            <Field label="Sequence / task (optional)">
              {tasks.isLoading ? (
                <Loading className="py-2" />
              ) : (
                <SimpleSelect
                  allowNone
                  value={draft.taskId ? String(draft.taskId) : null}
                  onChange={value =>
                    change("taskId", value ? Number(value) : null)
                  }
                  options={(tasks.data ?? []).map(task => ({
                    value: String(task.id),
                    label: `${task.wbs ? `${task.wbs} · ` : ""}${task.name} (${task.kind})`,
                  }))}
                />
              )}
              {tasks.error && (
                <ErrorState className="m-0 mt-2" error={tasks.error} />
              )}
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Start date">
                <DateInput
                  value={draft.startDate}
                  onChange={value => change("startDate", value ?? "")}
                />
              </Field>
              <Field label="End date (inclusive)">
                <DateInput
                  value={draft.endDate}
                  onChange={value => change("endDate", value ?? "")}
                />
              </Field>
            </div>
            <RentalEstimate
              equipmentId={draft.equipmentId}
              start={draft.startDate}
              end={draft.endDate}
            />
            {draft.startDate > draft.endDate && (
              <p role="alert" className="text-[var(--ks-red-strong)]">
                End date must be on or after start date.
              </p>
            )}
            <Field label="Status">
              <SimpleSelect
                value={draft.status}
                onChange={value => change("status", value ?? "planned")}
                options={BOOKING_STATUS_LABELS}
              />
            </Field>
            <Field label="Operator">
              <Input
                value={draft.operator}
                maxLength={200}
                onChange={event => change("operator", event.target.value)}
              />
            </Field>
            <Field label="Notes">
              <Textarea
                value={draft.notes}
                maxLength={1000}
                rows={4}
                onChange={event => change("notes", event.target.value)}
              />
            </Field>
          </fieldset>
        ) : (
          booking && (
            <div className="space-y-4">
              <Field label="Dates">
                {fmtDate(booking.startDate)} – {fmtDate(booking.endDate)}{" "}
                (inclusive)
              </Field>
              <RentalEstimate
                equipmentId={booking.equipmentId}
                start={booking.startDate}
                end={booking.endDate}
              />
              <Field label="Status">
                <BookingStatusPill status={booking.status} />
              </Field>
              <Field label="Sequence / task">
                {tasks.data?.find(task => task.id === booking.taskId)?.name ??
                  "—"}
              </Field>
              <Field label="Operator">{booking.operator || "—"}</Field>
              <Field label="Notes">
                <div className="whitespace-pre-wrap">
                  {booking.notes || "—"}
                </div>
              </Field>
            </div>
          )
        )}
        {conflicts.length > 0 && (
          <section
            role="alert"
            className="space-y-3 border-2 border-[var(--ks-red-strong)] bg-[var(--ks-red-soft)] p-4"
          >
            <div className="font-semibold text-[var(--ks-red-strong)]">
              Conflict · not saved
            </div>
            <p className="text-sm">
              This unit is already booked. Change the dates or choose “Save
              anyway” to acknowledge the conflict.
            </p>
            {conflicts.map(conflict => (
              <div key={conflict.id} className="text-sm">
                <div className="font-medium">{conflict.jobLabel}</div>
                <div>
                  {fmtDate(conflict.startDate)} – {fmtDate(conflict.endDate)}
                </div>
              </div>
            ))}
          </section>
        )}
        {booking && !booking.hiddenJob && (
          <section className="space-y-3 border-t border-[var(--ks-rule)] pt-4">
            <div className="ks-section-title">Reported equipment hours</div>
            <p className="text-[12px] text-[var(--ks-muted)]">
              All daily-report statuses are included. Warnings apply to past
              days only; unbooked hours are not covered by any booking for this
              unit and job.
            </p>
            <BookingHours booking={booking} />
            {booking.conflict && <Pill tone="red">Conflict</Pill>}
            {booking.updatedAt && (
              <div className="text-xs text-[var(--ks-muted)]">
                Last updated {fmtDateTime(booking.updatedAt)}
              </div>
            )}
            <Link
              className="inline-flex min-h-12 items-center text-[var(--ks-accent-ink)] underline"
              href={`/jobs/${booking.projectId}/daily`}
            >
              Open job daily reports
            </Link>
          </section>
        )}
      </div>
    </RecordDrawer>
  );
}

/** Rental charge for the booked term, for units priced by the day / week / month (rates visible to rate viewers only). */
function RentalEstimate({
  equipmentId,
  start,
  end,
}: {
  equipmentId: number | null;
  start: string;
  end: string;
}) {
  const { ref } = useRefData();
  const unit = ref?.equipment.find(e => e.id === equipmentId);
  if (
    !unit ||
    !isRentalBasis(unit.chargeBasis) ||
    unit.dailyRate == null ||
    !isPlainDay(start) ||
    !isPlainDay(end) ||
    end < start
  )
    return null;
  const days = rentalDays(start, end);
  const charge = rentalCharge(
    {
      ...unit,
      hourlyRate: unit.hourlyRate ?? 0,
      standbyRate: unit.standbyRate ?? 0,
      dailyRate: unit.dailyRate ?? 0,
      weeklyRate: unit.weeklyRate ?? 0,
      monthlyRate: unit.monthlyRate ?? 0,
    },
    days
  );
  return (
    <Field label="Rental charge for this booking">
      {charge.cost == null ? (
        <span className="text-[var(--ks-red-strong)]">
          Not priced: {charge.reason} (Settings → Equipment).
        </span>
      ) : (
        <span>
          {fmtMoney(charge.cost)} · {days} rental day{days === 1 ? "" : "s"}{" "}
          (return day not charged) = {charge.breakdown} ·{" "}
          {CHARGE_BASES[unit.chargeBasis as ChargeBasis]}. Counts toward job
          cost once confirmed or on site.
        </span>
      )}
    </Field>
  );
}
