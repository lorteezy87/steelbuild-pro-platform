import { describe, expect, it } from "vitest";
import {
  bookingsConflict,
  conflictPairs,
  findBookingConflicts,
  hoursOutsideBookings,
  inclusiveOverlap,
  isPlainDay,
  plainDays,
  rollUpBookingHours,
  shiftDay,
  type BookingRange,
  type EquipmentHoursLine,
} from "./equipmentCal";
const booking = (patch: Partial<BookingRange> = {}): BookingRange => ({
  id: 1,
  equipmentId: 7,
  projectId: 10,
  startDate: "2026-11-02",
  endDate: "2026-11-04",
  status: "confirmed",
  ...patch,
});
const line = (patch: Partial<EquipmentHoursLine> = {}): EquipmentHoursLine => ({
  reportId: 101,
  equipmentId: 7,
  projectId: 10,
  reportDate: "2026-11-02",
  operatingHours: 6,
  standbyHours: 2,
  ...patch,
});
describe("equipment booking overlaps", () => {
  it("includes a shared end/start day", () =>
    expect(
      bookingsConflict(
        booking(),
        booking({ id: 2, startDate: "2026-11-04", endDate: "2026-11-08" })
      )
    ).toBe(true));
  it("does not overlap the following day", () =>
    expect(
      bookingsConflict(
        booking(),
        booking({ id: 2, startDate: "2026-11-05", endDate: "2026-11-08" })
      )
    ).toBe(false));
  it("detects contained and equal ranges", () => {
    expect(inclusiveOverlap(booking(), booking())).toBe(true);
    expect(
      bookingsConflict(
        booking(),
        booking({ id: 2, startDate: "2026-11-03", endDate: "2026-11-03" })
      )
    ).toBe(true);
  });
  it("does not conflict with the same persisted booking", () =>
    expect(bookingsConflict(booking(), booking())).toBe(false));
  it("does conflict for new bookings without IDs", () =>
    expect(
      bookingsConflict(booking({ id: undefined }), booking({ id: undefined }))
    ).toBe(true));
  it("ignores bookings on another unit but not on another job", () => {
    expect(
      bookingsConflict(booking(), booking({ id: 2, equipmentId: 8 }))
    ).toBe(false);
    expect(bookingsConflict(booking(), booking({ id: 2, projectId: 20 }))).toBe(
      true
    );
  });
  it.each(["cancelled", "released"])("excludes %s on either side", status => {
    expect(bookingsConflict(booking({ status }), booking({ id: 2 }))).toBe(
      false
    );
    expect(bookingsConflict(booking(), booking({ id: 2, status }))).toBe(false);
  });
  it.each(["planned", "confirmed", "onsite"])("reserves %s bookings", status =>
    expect(bookingsConflict(booking({ status }), booking({ id: 2 }))).toBe(true)
  );
  it("rejects inverted ranges", () =>
    expect(
      inclusiveOverlap(booking({ startDate: "2026-11-05" }), booking())
    ).toBe(false));
  it("finds conflicts while excluding own ID", () =>
    expect(
      findBookingConflicts(booking(), [
        booking(),
        booking({ id: 2 }),
        booking({ id: 3, status: "released" }),
      ]).map(row => row.id)
    ).toEqual([2]));
  it("emits each conflict pair only once", () =>
    expect(
      conflictPairs([booking(), booking({ id: 2 }), booking({ id: 3 })]).map(
        pair => [pair.a.id, pair.b.id]
      )
    ).toEqual([
      [1, 2],
      [1, 3],
      [2, 3],
    ]));
});
describe("plain calendar dates", () => {
  it("validates actual dates and leap days", () => {
    expect(isPlainDay("2024-02-29")).toBe(true);
    for (const value of [
      "2026-02-29",
      "2026-11-31",
      "2026-13-01",
      "11/2/2026",
      "2026-1-01",
    ])
      expect(isPlainDay(value)).toBe(false);
  });
  it("iterates inclusive dates without timezone shifts", () => {
    expect(plainDays("2026-10-31", "2026-11-02")).toEqual([
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(plainDays("2026-11-03", "2026-11-02")).toEqual([]);
  });
});
describe("equipment daily-report hours", () => {
  it("sums only the matching unit/job within inclusive booking dates", () => {
    const result = rollUpBookingHours(
      booking(),
      [
        line(),
        line({
          reportId: 102,
          reportDate: "2026-11-04",
          operatingHours: 3,
          standbyHours: 1,
        }),
        line({ equipmentId: 8 }),
        line({ projectId: 20 }),
        line({ reportDate: "2026-11-05", operatingHours: 9 }),
      ],
      "2026-11-10"
    );
    expect(result.operatingHours).toBe(9);
    expect(result.standbyHours).toBe(3);
    expect(result.reports.map(report => report.id)).toEqual([101, 102]);
    expect(result.hoursReportedOutsideBooking).toBe(true);
    expect(result.missingDays).toEqual(["2026-11-03"]);
  });
  it("deduplicates report links but not hours on separate lines", () => {
    const result = rollUpBookingHours(
      booking(),
      [line(), line()],
      "2026-11-03"
    );
    expect(result.operatingHours).toBe(12);
    expect(result.reports).toHaveLength(1);
  });
  it("does not flag today or future days as missing", () => {
    const result = rollUpBookingHours(booking(), [], "2026-11-02");
    expect(result.bookedNoHoursReported).toBe(false);
    expect(result.missingDays).toEqual([]);
  });
  it("flags past booking days with no reported hours", () => {
    const result = rollUpBookingHours(booking(), [], "2026-11-04");
    expect(result.bookedNoHoursReported).toBe(true);
    expect(result.missingDays).toEqual(["2026-11-02", "2026-11-03"]);
  });
  it("accepts standby-only reporting but not zero-hour lines", () => {
    const result = rollUpBookingHours(
      booking(),
      [
        line({ operatingHours: 0, standbyHours: 1 }),
        line({ reportDate: "2026-11-03", operatingHours: 0, standbyHours: 0 }),
      ],
      "2026-11-04"
    );
    expect(result.missingDays).toEqual(["2026-11-03"]);
  });
  it("excludes current/future and zero-hour outside reports", () => {
    const result = rollUpBookingHours(
      booking(),
      [
        line({ reportDate: "2026-11-05" }),
        line({ reportDate: "2026-11-01", operatingHours: 0, standbyHours: 0 }),
      ],
      "2026-11-05"
    );
    expect(result.hoursReportedOutsideBooking).toBe(false);
  });
  it("does not flag another valid booking's hours as outside", () => {
    const second = booking({
      id: 2,
      startDate: "2026-11-05",
      endDate: "2026-11-07",
    });
    const result = rollUpBookingHours(
      booking(),
      [line({ reportDate: "2026-11-06" })],
      "2026-11-10",
      [booking(), second]
    );
    expect(result.hoursReportedOutsideBooking).toBe(false);
  });
  it("released historical bookings cover reports; cancelled bookings do not", () => {
    const outside = line({ reportDate: "2026-11-06" });
    const second = booking({
      id: 2,
      startDate: "2026-11-05",
      endDate: "2026-11-07",
      status: "released",
    });
    expect(hoursOutsideBookings([outside], [second], "2026-11-10")).toEqual([]);
    expect(
      hoursOutsideBookings(
        [outside],
        [{ ...second, status: "cancelled" }],
        "2026-11-10"
      )
    ).toEqual([outside]);
  });
  it("suppresses discrepancy flags for a cancelled reservation", () => {
    const result = rollUpBookingHours(
      booking({ status: "cancelled" }),
      [line({ reportDate: "2026-11-01" })],
      "2026-11-10"
    );
    expect(result.bookedNoHoursReported).toBe(false);
    expect(result.hoursReportedOutsideBooking).toBe(false);
  });
  it("rounds sums to hundredths without altering the lines", () => {
    const result = rollUpBookingHours(
      booking(),
      [
        line({ operatingHours: 0.1, standbyHours: 0 }),
        line({ operatingHours: 0.2, standbyHours: 0 }),
      ],
      "2026-11-03"
    );
    expect(result.operatingHours).toBe(0.3);
  });
});
