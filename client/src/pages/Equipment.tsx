import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Link } from "wouter";
import { SimpleSelect } from "@/components/ks/Controls";
import {
  EmptyState,
  ErrorState,
  Kpi,
  Loading,
  PageHeader,
  Panel,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { usePrefs } from "@/lib/prefs";
import { useRefData } from "@/lib/ref";
import { addDays, fmtDate, fmtHours, fmtNum, parseDay } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { BOOKING_STATUSES, EQUIPMENT_TYPES } from "@shared/equipmentCal";
import { BookingDrawer } from "@/features/equipment/BookingDrawer";
import {
  BookingStatusPill,
  type CalendarBooking,
} from "@/features/equipment/BookingDetails";
import { EquipmentTimeline } from "@/features/equipment/EquipmentTimeline";
export default function Equipment() {
  const { today, ref } = useRefData();
  const { prefs } = usePrefs();
  const currentWeek = () => {
    const weekday = parseDay(today).getUTCDay();
    return addDays(
      today,
      -(prefs.formats.weekStart === "sun" ? weekday : (weekday + 6) % 7)
    );
  };
  const [from, setFrom] = useState(currentWeek);
  const [navigated, setNavigated] = useState(false);
  // Ref/prefs may finish loading after mount: use organization today and the chosen week start.
  useEffect(() => {
    if (!navigated) setFrom(currentWeek());
  }, [today, prefs.formats.weekStart, navigated]);
  const [weeks, setWeeks] = useState("4");
  const [type, setType] = useState("all");
  const [job, setJob] = useState("all");
  const [cancelled, setCancelled] = useState(false);
  const [selected, setSelected] = useState<{
    booking: CalendarBooking | null;
    unit?: number;
    day: string;
  } | null>(null);
  const to = addDays(from, Number(weeks) * 7 - 1);
  const query = trpc.equipmentCal.calendar.useQuery(
    {
      from,
      to,
      equipmentType:
        type === "all" ? undefined : (type as (typeof EQUIPMENT_TYPES)[number]),
      projectId: job === "all" ? undefined : Number(job),
      includeCancelled: cancelled,
    },
    { refetchInterval: 60_000 }
  );
  const utils = trpc.useUtils();
  const refresh = () => {
    void utils.equipmentCal.calendar.invalidate();
  };
  const data = query.data;
  const navigate = (day: string) => {
    setNavigated(true);
    setFrom(day);
  };
  return (
    <>
      <PageHeader
        eyebrow="Field planning"
        title="Crane & equipment calendar"
        subtitle="Reserve units by job, resolve double bookings, and reconcile daily-report hours."
        actions={
          data?.jobs.some(item => item.canEdit) && (
            <Button onClick={() => setSelected({ booking: null, day: from })}>
              <Plus className="size-4" /> New booking
            </Button>
          )
        }
      />
      <div className="space-y-4 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Active units" value={fmtNum(data?.units.length ?? 0)} />
          <Kpi
            label="Bookings in range"
            value={fmtNum(data?.bookings.length ?? 0)}
          />
          <Kpi
            label="Double-booking conflicts"
            value={fmtNum(data?.conflicts.length ?? 0)}
            tone={data?.conflicts.length ? "red" : "green"}
          />
          <Kpi
            label="Hour discrepancies"
            value={fmtNum(
              data?.bookings.filter(
                item =>
                  item.hours?.bookedNoHoursReported ||
                  item.hours?.hoursReportedOutsideBooking
              ).length ?? 0
            )}
            tone="amber"
            sub="Past days only"
          />
        </div>
        <Panel
          title="Equipment timeline"
          actions={
            <span className="num text-xs">
              {fmtDate(from)} – {fmtDate(to)}
            </span>
          }
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ks-rule)] p-3">
            <div className="flex gap-1">
              <Button
                variant="outline"
                className="min-h-12"
                aria-label="Previous range"
                onClick={() => navigate(addDays(from, -Number(weeks) * 7))}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="outline"
                className="min-h-12"
                onClick={() => navigate(currentWeek())}
              >
                Today
              </Button>
              <Button
                variant="outline"
                className="min-h-12"
                aria-label="Next range"
                onClick={() => navigate(addDays(from, Number(weeks) * 7))}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
            <div className="w-32" aria-label="Calendar range">
              <SimpleSelect
                value={weeks}
                onChange={value => setWeeks(value ?? "4")}
                options={{ "2": "2 weeks", "4": "4 weeks", "8": "8 weeks" }}
              />
            </div>
            <div className="w-40" aria-label="Equipment type filter">
              <SimpleSelect
                value={type}
                onChange={value => setType(value ?? "all")}
                options={[
                  { value: "all", label: "All equipment types" },
                  ...EQUIPMENT_TYPES.map(value => ({
                    value,
                    label: value.charAt(0).toUpperCase() + value.slice(1),
                  })),
                ]}
              />
            </div>
            <div className="w-full sm:w-64" aria-label="Job filter">
              <SimpleSelect
                value={job}
                onChange={value => setJob(value ?? "all")}
                options={[
                  { value: "all", label: "All visible jobs" },
                  ...(data?.jobs ?? []).map(item => ({
                    value: String(item.id),
                    label: [item.code, item.name].filter(Boolean).join(" · "),
                  })),
                ]}
              />
            </div>
            <label className="flex min-h-12 cursor-pointer items-center gap-2 px-2 text-sm">
              <input
                type="checkbox"
                checked={cancelled}
                onChange={event => setCancelled(event.target.checked)}
                className="size-4 accent-[var(--ks-accent)]"
              />
              Show cancelled
            </label>
          </div>
          <div className="flex flex-wrap gap-2 border-b border-[var(--ks-rule)] px-3 py-2">
            {BOOKING_STATUSES.map(status => (
              <BookingStatusPill key={status} status={status} />
            ))}
            <span className="self-center text-xs text-[var(--ks-muted)]">
              Red outline = conflict · End dates are inclusive
            </span>
          </div>
          {query.isLoading ? (
            <Loading />
          ) : query.error ? (
            <ErrorState error={query.error} />
          ) : (
            data && (
              <EquipmentTimeline
                data={data}
                from={from}
                to={to}
                onOpen={booking =>
                  setSelected({ booking, day: booking.startDate })
                }
                onNew={(unit, day) => setSelected({ booking: null, unit, day })}
              />
            )
          )}
          <div className="border-t border-[var(--ks-rule)] px-3 py-3 text-xs text-[var(--ks-muted)]">
            Hours include all daily-report statuses. Bookings on jobs you cannot
            view remain visible as “Booked — other job” without job details.
            Hidden-job reservations stay visible when filtering a job to avoid
            missing conflicts.
            {ref?.me.isAdmin && (
              <>
                {" "}
                <Link
                  href="/admin/equipment"
                  className="text-[var(--ks-accent-ink)] underline"
                >
                  Manage equipment units
                </Link>
                .
              </>
            )}
          </div>
        </Panel>
        {data && (
          <Panel
            title="Double-booking conflicts"
            actions={
              <span className="num text-xs">
                {fmtNum(data.conflicts.length)}
              </span>
            }
          >
            {!data.conflicts.length ? (
              <EmptyState
                title="No double bookings in this range"
                body="Released and cancelled bookings do not reserve a unit."
              />
            ) : (
              <div className="divide-y divide-[var(--ks-rule)]">
                {data.conflicts.map(pair => (
                  <div
                    key={`${pair.a.id}-${pair.b.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--ks-red-strong)]">
                        Conflict ·{" "}
                        {
                          data.units.find(
                            unit => unit.id === pair.a.equipmentId
                          )?.name
                        }
                      </div>
                      <div className="mt-1 text-sm">
                        {pair.a.jobLabel} / {pair.b.jobLabel}
                      </div>
                      <div className="num mt-1 text-xs text-[var(--ks-muted)]">
                        {fmtDate(pair.from)} – {fmtDate(pair.to)}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[pair.a, pair.b].map(item => {
                        const booking = data.bookings.find(
                          row => row.id === item.id
                        );
                        return booking && !booking.hiddenJob ? (
                          <Button
                            key={item.id}
                            variant="outline"
                            className="min-h-12"
                            onClick={() =>
                              setSelected({ booking, day: booking.startDate })
                            }
                          >
                            {booking.canEdit ? "Resolve" : "View"} booking
                          </Button>
                        ) : null;
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        )}
        {data && data.unbookedHours.length > 0 && (
          <Panel
            title="Hours reported outside booking"
            actions={
              <span className="num text-xs">
                {fmtNum(data.unbookedHours.length)} reports
              </span>
            }
          >
            <p className="border-b border-[var(--ks-rule)] p-3 text-xs text-[var(--ks-muted)]">
              Past-day equipment hours in this range with no matching
              non-cancelled booking for the same unit and job.
            </p>
            <div className="divide-y divide-[var(--ks-rule)]">
              {data.unbookedHours.map(line => (
                <div
                  key={`${line.reportId}-${line.equipmentId}`}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <div>
                    <div className="font-medium">
                      {
                        data.units.find(unit => unit.id === line.equipmentId)
                          ?.name
                      }{" "}
                      · {line.jobLabel}
                    </div>
                    <div className="num mt-1 text-sm text-[var(--ks-muted)]">
                      {fmtDate(line.date)} · {fmtHours(line.operatingHours)}{" "}
                      operating · {fmtHours(line.standbyHours)} standby
                    </div>
                  </div>
                  <Link
                    className="inline-flex min-h-12 items-center text-[var(--ks-accent-ink)] underline"
                    href={`/jobs/${line.projectId}/daily/${line.reportId}`}
                  >
                    Open daily report
                  </Link>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
      {selected && data && (
        <BookingDrawer
          key={`${selected.booking?.id ?? "new"}-${selected.unit ?? "any"}-${selected.day}`}
          data={data}
          booking={selected.booking}
          initialUnit={selected.unit}
          initialDay={selected.day}
          onChanged={refresh}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}
