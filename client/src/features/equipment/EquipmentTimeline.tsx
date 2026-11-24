import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { diffDays, dow, fmtDate, fmtHours } from "@/lib/format";
import {
  BOOKING_STATUS_LABELS,
  plainDays,
  reservesEquipment,
  type BookingStatus,
} from "@shared/equipmentCal";
import {
  BookingHours,
  BookingStatusPill,
  type CalendarBooking,
  type EquipmentCalendar,
} from "./BookingDetails";
const BAR_TONE: Record<BookingStatus, string> = {
  planned:
    "bg-[var(--ks-amber-soft)] text-[var(--ks-ink)] border-[var(--ks-amber)]",
  confirmed:
    "bg-[var(--ks-blue-soft)] text-[var(--ks-ink)] border-[var(--ks-blue)]",
  onsite:
    "bg-[var(--ks-green-soft)] text-[var(--ks-ink)] border-[var(--ks-green)]",
  released:
    "bg-[var(--ks-gray-soft)] text-[var(--ks-ink)] border-[var(--ks-rule)]",
  cancelled:
    "bg-[var(--ks-red-soft)] text-[var(--ks-ink)] border-[var(--ks-red-strong)]",
};
const BAR_DOT: Record<BookingStatus, string> = {
  planned: "bg-[var(--ks-amber)]",
  confirmed: "bg-[var(--ks-blue)]",
  onsite: "bg-[var(--ks-green)]",
  released: "bg-[var(--ks-muted)]",
  cancelled: "bg-[var(--ks-red-strong)]",
};
function bookingLanes(bookings: CalendarBooking[]) {
  const ends: string[] = [];
  return [...bookings]
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id - b.id)
    .map(booking => {
      let lane = ends.findIndex(end => end < booking.startDate);
      if (lane < 0) lane = ends.length;
      ends[lane] = booking.endDate;
      return { booking, lane };
    });
}
export function EquipmentTimeline({
  data,
  from,
  to,
  onOpen,
  onNew,
}: {
  data: EquipmentCalendar;
  from: string;
  to: string;
  onOpen: (booking: CalendarBooking) => void;
  onNew: (unit: number, day: string) => void;
}) {
  const days = plainDays(from, to);
  const canCreate = data.jobs.some(job => job.canEdit);
  if (!data.units.length)
    return (
      <EmptyState
        title="No active equipment matches"
        body="Adjust the type filter. Equipment units are managed in Admin → Equipment."
      />
    );
  const meta = (unit: EquipmentCalendar["units"][number]) =>
    [unit.type, unit.capacity, unit.ownership, unit.vendor]
      .filter(Boolean)
      .join(" · ");
  return (
    <>
      <div
        className="hidden overflow-x-auto md:block"
        aria-label="Equipment booking timeline"
      >
        <div style={{ minWidth: 240 + days.length * 64 }}>
          <div
            className="sticky top-0 z-10 grid border-b border-[var(--ks-rule)] bg-[var(--ks-paper)]"
            style={{
              gridTemplateColumns: `240px repeat(${days.length}, 64px)`,
            }}
          >
            <div className="sticky left-0 z-20 border-r border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3">
              <div className="label-caps">Equipment unit</div>
              <div className="mt-1 text-xs text-[var(--ks-muted)]">
                Click an empty day to book
              </div>
            </div>
            {days.map(day => (
              <div
                key={day}
                className={`border-r border-[var(--ks-rule)] px-1 py-3 text-center text-[11px] ${day === data.today ? "bg-[var(--ks-accent-soft)] font-semibold" : ""}`}
              >
                <div className="text-[var(--ks-muted)]">{dow(day)}</div>
                <div className="num mt-1">{fmtDate(day)}</div>
              </div>
            ))}
          </div>
          {data.units.map(unit => {
            const bookings = data.bookings.filter(
              booking => booking.equipmentId === unit.id
            );
            const lanes = bookingLanes(bookings);
            const laneCount = Math.max(
              1,
              ...lanes.map(entry => entry.lane + 1)
            );
            return (
              <div
                key={unit.id}
                className="grid border-b border-[var(--ks-rule)]"
                style={{
                  gridTemplateColumns: `240px repeat(${days.length}, 64px)`,
                  gridTemplateRows: `repeat(${laneCount}, 112px)`,
                }}
              >
                <div
                  className="sticky left-0 z-10 border-r border-[var(--ks-rule)] bg-[var(--ks-paper)] p-3"
                  style={{ gridColumn: 1, gridRow: `1 / span ${laneCount}` }}
                >
                  <div className="font-semibold text-[var(--ks-ink)]">
                    {unit.name}
                  </div>
                  <div className="mt-1 text-[12px] text-[var(--ks-muted)]">
                    {meta(unit)}
                  </div>
                </div>
                {days.map((day, index) => {
                  const booked = bookings.some(
                    booking =>
                      booking.startDate <= day &&
                      booking.endDate >= day &&
                      reservesEquipment(booking.status)
                  );
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={!canCreate || booked}
                      onClick={() => onNew(unit.id, day)}
                      aria-label={`${unit.name}, ${fmtDate(day)}${booked ? ", booked" : ", create booking"}`}
                      className={`min-h-12 border-r border-[var(--ks-rule)] focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)] ${day === data.today ? "bg-[var(--ks-accent-soft)]" : ["Sat", "Sun"].includes(dow(day)) ? "bg-[var(--ks-bone)]" : "bg-[var(--ks-paper)]"} ${canCreate && !booked ? "hover:bg-[var(--ks-accent-soft)]" : ""}`}
                      style={{
                        gridColumn: index + 2,
                        gridRow: `1 / span ${laneCount}`,
                      }}
                    />
                  );
                })}
                {lanes.map(({ booking, lane }) => {
                  const start = Math.max(0, diffDays(from, booking.startDate));
                  const end = Math.min(
                    days.length - 1,
                    diffDays(from, booking.endDate)
                  );
                  return (
                    <button
                      key={booking.id}
                      type="button"
                      onClick={() => onOpen(booking)}
                      title={`${booking.jobLabel}: ${fmtDate(booking.startDate)} – ${fmtDate(booking.endDate)}${booking.conflict ? " · Conflict" : ""}`}
                      aria-label={`${booking.jobLabel}, ${BOOKING_STATUS_LABELS[booking.status as BookingStatus] ?? booking.status}, ${fmtDate(booking.startDate)} to ${fmtDate(booking.endDate)}${booking.conflict ? ", Conflict" : ""}`}
                      className={`z-[1] m-1 overflow-hidden rounded-sm border px-2 py-2 text-left text-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ks-accent)] ${BAR_TONE[booking.status as BookingStatus] ?? BAR_TONE.planned} ${booking.conflict ? "ring-2 ring-[var(--ks-red-strong)]" : ""}`}
                      style={{
                        gridColumn: `${start + 2} / ${end + 3}`,
                        gridRow: lane + 1,
                      }}
                    >
                      <div className="truncate font-semibold">
                        {booking.jobLabel}
                      </div>
                      <div className="mt-1 flex items-center gap-1">
                        <span
                          className={`size-1.5 shrink-0 rounded-full ${BAR_DOT[booking.status as BookingStatus] ?? BAR_DOT.planned}`}
                        />
                        <span className="truncate">
                          {booking.conflict && (
                            <span className="font-semibold text-[var(--ks-red-strong)]">
                              Conflict ·{" "}
                            </span>
                          )}
                          {BOOKING_STATUS_LABELS[
                            booking.status as BookingStatus
                          ] ?? booking.status}
                        </span>
                      </div>
                      {booking.hours && (
                        <>
                          <div className="num mt-1 truncate">
                            {fmtHours(booking.hours.operatingHours)} operating ·{" "}
                            {fmtHours(booking.hours.standbyHours)} standby
                          </div>
                          {(booking.hours.bookedNoHoursReported ||
                            booking.hours.hoursReportedOutsideBooking) && (
                            <div className="mt-1 truncate text-[var(--ks-amber)]">
                              {booking.hours.bookedNoHoursReported
                                ? "Booked, no hours reported"
                                : "Hours reported outside booking"}
                              {booking.hours.bookedNoHoursReported &&
                              booking.hours.hoursReportedOutsideBooking
                                ? " · Outside hours"
                                : ""}
                            </div>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <div className="divide-y divide-[var(--ks-rule)] md:hidden">
        {data.units.map(unit => {
          const bookings = data.bookings
            .filter(booking => booking.equipmentId === unit.id)
            .sort((a, b) => a.startDate.localeCompare(b.startDate));
          return (
            <section key={unit.id} className="space-y-3 p-4">
              <header>
                <h3 className="font-semibold">{unit.name}</h3>
                <div className="mt-1 text-[12px] text-[var(--ks-muted)]">
                  {meta(unit)}
                </div>
              </header>
              {!bookings.length && (
                <p className="text-sm text-[var(--ks-muted)]">
                  No bookings in this range.
                </p>
              )}
              {bookings.map(booking => (
                <article
                  key={booking.id}
                  className={`space-y-2 rounded-sm border bg-[var(--ks-paper)] p-3 ${booking.conflict ? "border-2 border-[var(--ks-red-strong)]" : "border-[var(--ks-rule)]"}`}
                >
                  <button
                    className="min-h-12 w-full text-left font-medium text-[var(--ks-accent-ink)]"
                    onClick={() => onOpen(booking)}
                  >
                    {booking.jobLabel}
                  </button>
                  <div className="num text-[13px]">
                    {fmtDate(booking.startDate)} – {fmtDate(booking.endDate)}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <BookingStatusPill status={booking.status} />
                    {booking.conflict && <Pill tone="red">Conflict</Pill>}
                  </div>
                  <BookingHours booking={booking} />
                </article>
              ))}
              {canCreate && (
                <Button
                  variant="outline"
                  className="min-h-12 w-full"
                  onClick={() => onNew(unit.id, from)}
                >
                  Book {unit.name}
                </Button>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
