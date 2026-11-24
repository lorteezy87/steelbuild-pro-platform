import { and, eq, inArray } from "drizzle-orm";
import {
  dailyReportEquipment,
  dailyReports,
  equipment,
  equipmentBookings,
} from "../../drizzle/schema";
import { db } from "../db";
import {
  rentalDays,
  isRentalBasis,
  ON_RENT_STATUSES,
  rentalCharge,
} from "@shared/equipmentPricing";

const round2 = (n: number) => Math.round(n * 100) / 100;
type D = Awaited<ReturnType<typeof db>>;

export type RentalLine = {
  bookingId: number;
  equipmentId: number;
  equipmentName: string;
  chargeBasis: string;
  startDate: string;
  endDate: string;
  status: string;
  daysToDate: number;
  costToDate: number | null;
  breakdownToDate: string;
  /** Whole booked term (start → end), i.e. the rental commitment. */
  termDays: number;
  termCost: number | null;
  problem: string | null;
};

/**
 * Rental cost for one job from on-rent bookings of rental-priced equipment (day / week / month / best).
 * Cost to date runs from the booking start through min(end, asOf). Usage of rental-priced equipment on an
 * approved daily report with no on-rent booking covering that day is reported, never silently priced at $0.
 */
export async function projectRentals(projectId: number, asOf: string, d?: D) {
  d ??= await db();
  const rows = await d
    .select({ b: equipmentBookings, e: equipment })
    .from(equipmentBookings)
    .innerJoin(equipment, eq(equipment.id, equipmentBookings.equipmentId))
    .where(
      and(
        eq(equipmentBookings.projectId, projectId),
        inArray(equipmentBookings.status, [...ON_RENT_STATUSES])
      )
    );
  const lines: RentalLine[] = [];
  for (const { b, e } of rows) {
    if (!isRentalBasis(e.chargeBasis)) continue;
    const daysToDate = rentalDays(b.startDate, b.endDate, asOf);
    const termDays = rentalDays(b.startDate, b.endDate);
    const toDate = rentalCharge(e, daysToDate);
    const term = rentalCharge(e, termDays);
    lines.push({
      bookingId: b.id,
      equipmentId: e.id,
      equipmentName: e.name,
      chargeBasis: e.chargeBasis,
      startDate: b.startDate,
      endDate: b.endDate,
      status: b.status,
      daysToDate,
      termDays,
      costToDate: toDate.cost,
      breakdownToDate: toDate.cost == null ? "" : toDate.breakdown,
      termCost: term.cost,
      problem: toDate.cost == null ? toDate.reason : null,
    });
  }
  // Rental-priced units used on approved daily reports without an on-rent booking that day.
  const used = await d
    .select({
      equipmentId: dailyReportEquipment.equipmentId,
      date: dailyReports.reportDate,
      name: equipment.name,
      basis: equipment.chargeBasis,
    })
    .from(dailyReportEquipment)
    .innerJoin(dailyReports, eq(dailyReports.id, dailyReportEquipment.reportId))
    .innerJoin(equipment, eq(equipment.id, dailyReportEquipment.equipmentId))
    .where(
      and(
        eq(dailyReports.projectId, projectId),
        eq(dailyReports.status, "approved")
      )
    );
  const unbooked = new Map<string, Set<string>>();
  for (const u of used) {
    if (!isRentalBasis(u.basis)) continue;
    const covered = rows.some(
      ({ b }) =>
        b.equipmentId === u.equipmentId &&
        b.startDate <= u.date &&
        b.endDate >= u.date
    );
    if (!covered)
      (
        unbooked.get(u.name) ?? unbooked.set(u.name, new Set()).get(u.name)!
      ).add(u.date);
  }
  const priced = lines.filter(l => l.costToDate != null);
  return {
    costToDate: round2(priced.reduce((s, l) => s + (l.costToDate ?? 0), 0)),
    termCost: round2(lines.reduce((s, l) => s + (l.termCost ?? 0), 0)),
    lines: lines.sort((a, b) => a.startDate.localeCompare(b.startDate)),
    unpriced: lines
      .filter(l => l.costToDate == null)
      .map(l => `${l.equipmentName} (${l.problem})`),
    unbookedUsage: [...unbooked].map(([equipmentName, dates]) => ({
      equipmentName,
      dates: [...dates].sort(),
    })),
  };
}
