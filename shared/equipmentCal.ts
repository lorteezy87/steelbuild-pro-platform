/** Calendar dates are ISO plain days; comparisons never pass through local time. */
export const BOOKING_STATUSES = [
  "planned",
  "confirmed",
  "onsite",
  "released",
  "cancelled",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  planned: "Planned",
  confirmed: "Confirmed",
  onsite: "On site",
  released: "Released",
  cancelled: "Cancelled",
};
export const EQUIPMENT_TYPES = [
  "crane",
  "lift",
  "welder",
  "forklift",
  "compressor",
  "other",
] as const;
export type BookingRange = {
  id?: number;
  equipmentId: number;
  projectId: number;
  startDate: string;
  endDate: string;
  status: string;
};
export type EquipmentHoursLine = {
  reportId: number;
  equipmentId: number;
  projectId: number;
  reportDate: string;
  operatingHours: number;
  standbyHours: number;
};
export function isPlainDay(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function plainDays(from: string, to: string): string[] {
  if (!isPlainDay(from) || !isPlainDay(to) || from > to) return [];
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);
  return days;
}
export function inclusiveOverlap(
  a: Pick<BookingRange, "startDate" | "endDate">,
  b: Pick<BookingRange, "startDate" | "endDate">
): boolean {
  return (
    a.startDate <= a.endDate &&
    b.startDate <= b.endDate &&
    a.startDate <= b.endDate &&
    b.startDate <= a.endDate
  );
}
export function reservesEquipment(status: string): boolean {
  return status !== "cancelled" && status !== "released";
}
export function bookingsConflict(a: BookingRange, b: BookingRange): boolean {
  return (
    (a.id == null || b.id == null || a.id !== b.id) &&
    a.equipmentId === b.equipmentId &&
    reservesEquipment(a.status) &&
    reservesEquipment(b.status) &&
    inclusiveOverlap(a, b)
  );
}
export function findBookingConflicts<T extends BookingRange>(
  candidate: BookingRange,
  bookings: readonly T[]
): T[] {
  return bookings.filter(other => bookingsConflict(candidate, other));
}
export function conflictPairs<T extends BookingRange>(
  bookings: readonly T[]
): { a: T; b: T }[] {
  const result: { a: T; b: T }[] = [];
  for (let i = 0; i < bookings.length; i++) {
    for (let j = i + 1; j < bookings.length; j++) {
      if (bookingsConflict(bookings[i], bookings[j]))
        result.push({ a: bookings[i], b: bookings[j] });
    }
  }
  return result;
}
const positiveHours = (line: EquipmentHoursLine) =>
  line.operatingHours > 0 || line.standbyHours > 0;
export function hoursOutsideBookings(
  lines: readonly EquipmentHoursLine[],
  bookings: readonly BookingRange[],
  today: string
): EquipmentHoursLine[] {
  return lines.filter(
    line =>
      line.reportDate < today &&
      positiveHours(line) &&
      !bookings.some(
        booking =>
          booking.status !== "cancelled" &&
          booking.equipmentId === line.equipmentId &&
          booking.projectId === line.projectId &&
          booking.startDate <= line.reportDate &&
          booking.endDate >= line.reportDate
      )
  );
}
/**
 * Totals include every daily-report line (draft/submitted/approved) within this booking.
 * Missing-day and unbooked-hours warnings use past days only. Outside hours are unmatched
 * by ANY non-cancelled booking for this unit/job, scoped by the caller's display range.
 */
export function rollUpBookingHours(
  booking: BookingRange,
  lines: readonly EquipmentHoursLine[],
  today: string,
  allBookings: readonly BookingRange[] = [booking]
) {
  const same = lines.filter(
    line =>
      line.equipmentId === booking.equipmentId &&
      line.projectId === booking.projectId
  );
  const inside = same.filter(
    line =>
      line.reportDate >= booking.startDate && line.reportDate <= booking.endDate
  );
  const outside = hoursOutsideBookings(same, allBookings, today);
  const reportedDays = new Set(
    inside.filter(positiveHours).map(line => line.reportDate)
  );
  const pastEnd =
    booking.endDate < today ? booking.endDate : shiftDay(today, -1);
  const missingDays =
    booking.status === "cancelled"
      ? []
      : plainDays(booking.startDate, pastEnd).filter(
          day => !reportedDays.has(day)
        );
  const reports = (rows: readonly EquipmentHoursLine[]) =>
    Array.from(
      new Map(
        rows.map(line => [
          line.reportId,
          {
            id: line.reportId,
            projectId: line.projectId,
            date: line.reportDate,
          },
        ])
      ).values()
    ).sort((a, b) => a.date.localeCompare(b.date));
  const rounded = (n: number) => Math.round(n * 100) / 100;
  return {
    operatingHours: rounded(
      inside.reduce((sum, line) => sum + line.operatingHours, 0)
    ),
    standbyHours: rounded(
      inside.reduce((sum, line) => sum + line.standbyHours, 0)
    ),
    bookedNoHoursReported: missingDays.length > 0,
    missingDays,
    hoursReportedOutsideBooking:
      booking.status !== "cancelled" && outside.length > 0,
    reports: reports(inside),
    outsideReports: booking.status === "cancelled" ? [] : reports(outside),
  };
}
