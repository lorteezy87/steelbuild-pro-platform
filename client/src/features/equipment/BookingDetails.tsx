import { Link } from "wouter";
import { Pill, type Tone } from "@/components/ks/Status";
import { fmtDate, fmtHours } from "@/lib/format";
import type { RouterOutputs } from "@/lib/ref";
import {
  BOOKING_STATUS_LABELS,
  type BookingStatus,
} from "@shared/equipmentCal";
export type EquipmentCalendar = RouterOutputs["equipmentCal"]["calendar"];
export type CalendarBooking = EquipmentCalendar["bookings"][number];
export const STATUS_TONES: Record<BookingStatus, Tone> = {
  planned: "amber",
  confirmed: "blue",
  onsite: "green",
  released: "gray",
  cancelled: "red",
};
export function BookingStatusPill({ status }: { status: string }) {
  return (
    <Pill dot tone={STATUS_TONES[status as BookingStatus] ?? "gray"}>
      {BOOKING_STATUS_LABELS[status as BookingStatus] ?? status}
    </Pill>
  );
}
export function BookingHours({
  booking,
  compact = false,
}: {
  booking: CalendarBooking;
  compact?: boolean;
}) {
  const hours = booking.hours;
  if (!hours) return null;
  return (
    <div className="space-y-2 text-[13px]">
      <div className="num">
        {fmtHours(hours.operatingHours)} operating ·{" "}
        {fmtHours(hours.standbyHours)} standby
      </div>
      {hours.bookedNoHoursReported && (
        <div className="text-[var(--ks-amber)]">
          Booked, no hours reported
          {!compact &&
            ` · ${hours.missingDays.length} past ${hours.missingDays.length === 1 ? "day" : "days"}`}
        </div>
      )}
      {hours.hoursReportedOutsideBooking && (
        <div className="text-[var(--ks-amber)]">
          Hours reported outside booking
        </div>
      )}
      {!compact && hours.missingDays.length > 0 && (
        <details className="text-[var(--ks-muted)]">
          <summary className="cursor-pointer py-2">
            Past days without reported hours
          </summary>
          <div className="mt-1 max-h-32 overflow-y-auto">
            {hours.missingDays.map(day => fmtDate(day)).join(" · ")}
          </div>
        </details>
      )}
      {!compact && hours.reports.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {hours.reports.map(report => (
            <Link
              key={report.id}
              className="inline-flex min-h-12 items-center text-[var(--ks-accent-ink)] underline"
              href={`/jobs/${report.projectId}/daily/${report.id}`}
            >
              Daily report · {fmtDate(report.date)}
            </Link>
          ))}
        </div>
      )}
      {!compact && hours.outsideReports.length > 0 && (
        <div>
          <div className="text-[var(--ks-muted)]">
            Unbooked reports in the selected calendar range
          </div>
          {hours.outsideReports.map(report => (
            <Link
              key={report.id}
              className="mr-4 inline-flex min-h-12 items-center text-[var(--ks-accent-ink)] underline"
              href={`/jobs/${report.projectId}/daily/${report.id}`}
            >
              {fmtDate(report.date)} · outside booking
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
