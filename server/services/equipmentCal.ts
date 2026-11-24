import { TRPCError } from "@trpc/server";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  companies,
  dailyReportEquipment,
  dailyReports,
  equipment,
  equipmentBookings,
  projects,
  tasks,
  type User,
} from "../../drizzle/schema";
import {
  conflictPairs,
  findBookingConflicts,
  hoursOutsideBookings,
  rollUpBookingHours,
  type BookingStatus,
} from "@shared/equipmentCal";
import { db } from "../db";
import { can } from "../security/access";
import {
  hasJobModuleAccess,
  requireJobModule,
  sec,
  visibleProjects,
} from "../security/guard";
import { orgToday } from "./calendars";
import { logActivity } from "./events";

type Ctx = { user: User; req: object; quiet?: boolean };
type Booking = typeof equipmentBookings.$inferSelect;
export type BookingInput = {
  id?: number;
  equipmentId: number;
  projectId: number;
  taskId?: number | null;
  startDate: string;
  endDate: string;
  status: BookingStatus;
  operator?: string | null;
  notes?: string | null;
  expectedUpdatedAt?: string;
  acknowledgeConflicts?: boolean;
};
export type CalendarInput = {
  from: string;
  to: string;
  equipmentType?: string;
  projectId?: number;
  includeCancelled?: boolean;
};
async function access(ctx: Ctx) {
  const security = await sec(ctx);
  if (!hasJobModuleAccess(security))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Job-module access is required to view equipment bookings.",
    });
  return { security, visible: new Set(await visibleProjects(ctx)) };
}
function publicBooking(
  booking: Booking,
  visible: Set<number>,
  labels: Map<number, { code: string | null; name: string }>
) {
  const allowed = visible.has(booking.projectId);
  return {
    id: booking.id,
    equipmentId: booking.equipmentId,
    startDate: booking.startDate,
    endDate: booking.endDate,
    status: booking.status,
    projectId: allowed ? booking.projectId : null,
    taskId: allowed ? booking.taskId : null,
    jobLabel: allowed
      ? [
          labels.get(booking.projectId)?.code,
          labels.get(booking.projectId)?.name ?? "Job",
        ]
          .filter(Boolean)
          .join(" · ")
      : "Booked — other job",
    operator: allowed ? booking.operator : null,
    notes: allowed ? booking.notes : null,
    createdBy: allowed ? booking.createdBy : null,
    updatedAt: allowed ? booking.updatedAt.toISOString() : null,
    hiddenJob: !allowed,
  };
}
export async function calendar(ctx: Ctx, input: CalendarInput) {
  const { security, visible } = await access(ctx);
  if (input.projectId && !visible.has(input.projectId))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You cannot view this job.",
    });
  const d = await db();
  const units = await d
    .select({
      id: equipment.id,
      name: equipment.name,
      type: equipment.type,
      capacity: equipment.capacity,
      ownership: equipment.ownership,
      vendor: companies.name,
    })
    .from(equipment)
    .leftJoin(companies, eq(companies.id, equipment.vendorCompanyId))
    .where(
      and(
        eq(equipment.isActive, true),
        input.equipmentType
          ? eq(equipment.type, input.equipmentType)
          : undefined
      )
    )
    .orderBy(asc(equipment.name));
  const jobRows = visible.size
    ? await d
        .select({ id: projects.id, code: projects.code, name: projects.name })
        .from(projects)
        .where(inArray(projects.id, [...visible]))
        .orderBy(asc(projects.name))
    : [];
  const jobs = jobRows.map(job => ({
    ...job,
    canEdit: can(security, "project.edit", job.id),
  }));
  const labels = new Map(jobRows.map(job => [job.id, job]));
  const all = units.length
    ? await d
        .select()
        .from(equipmentBookings)
        .where(
          inArray(
            equipmentBookings.equipmentId,
            units.map(unit => unit.id)
          )
        )
    : [];
  const displayed = all.filter(
    booking =>
      booking.startDate <= input.to &&
      booking.endDate >= input.from &&
      (input.includeCancelled || booking.status !== "cancelled") &&
      (!input.projectId ||
        booking.projectId === input.projectId ||
        !visible.has(booking.projectId))
  );
  // Reconcile complete booking ranges, not merely the clipped timeline segment.
  const own = displayed.filter(booking => visible.has(booking.projectId));
  const hoursFrom = own.reduce(
    (day, booking) => (booking.startDate < day ? booking.startDate : day),
    input.from
  );
  const hoursTo = own.reduce(
    (day, booking) => (booking.endDate > day ? booking.endDate : day),
    input.to
  );
  const lines =
    visible.size && units.length
      ? await d
          .select({
            reportId: dailyReports.id,
            projectId: dailyReports.projectId,
            reportDate: dailyReports.reportDate,
            equipmentId: dailyReportEquipment.equipmentId,
            operatingHours: dailyReportEquipment.operatingHours,
            standbyHours: dailyReportEquipment.standbyHours,
          })
          .from(dailyReportEquipment)
          .innerJoin(
            dailyReports,
            eq(dailyReports.id, dailyReportEquipment.reportId)
          )
          .where(
            and(
              inArray(dailyReports.projectId, [...visible]),
              inArray(
                dailyReportEquipment.equipmentId,
                units.map(unit => unit.id)
              ),
              gte(dailyReports.reportDate, hoursFrom),
              lte(dailyReports.reportDate, hoursTo)
            )
          )
      : [];
  const today = await orgToday();
  const pairs = conflictPairs(
    all.filter(
      booking => booking.startDate <= input.to && booking.endDate >= input.from
    )
  );
  const conflictIds = new Set(pairs.flatMap(pair => [pair.a.id, pair.b.id]));
  const bookings = displayed.map(booking => {
    // Totals cover full dates. Outside warnings only concern this selected timeline range.
    const hours = visible.has(booking.projectId)
      ? rollUpBookingHours(booking, lines, today, all)
      : null;
    if (hours) {
      hours.outsideReports = hours.outsideReports.filter(
        report => report.date >= input.from && report.date <= input.to
      );
      hours.hoursReportedOutsideBooking = hours.outsideReports.length > 0;
    }
    return {
      ...publicBooking(booking, visible, labels),
      canEdit:
        visible.has(booking.projectId) &&
        can(security, "project.edit", booking.projectId),
      conflict: conflictIds.has(booking.id),
      hours,
    };
  });
  const shown = new Set(displayed.map(booking => booking.id));
  const unbooked = new Map<
    string,
    {
      reportId: number;
      projectId: number;
      equipmentId: number;
      date: string;
      jobLabel: string;
      operatingHours: number;
      standbyHours: number;
    }
  >();
  for (const line of hoursOutsideBookings(lines, all, today)) {
    if (
      line.reportDate < input.from ||
      line.reportDate > input.to ||
      (input.projectId && line.projectId !== input.projectId)
    )
      continue;
    const key = `${line.reportId}-${line.equipmentId}`;
    const existing = unbooked.get(key);
    if (existing) {
      existing.operatingHours += line.operatingHours;
      existing.standbyHours += line.standbyHours;
    } else
      unbooked.set(key, {
        reportId: line.reportId,
        projectId: line.projectId,
        equipmentId: line.equipmentId,
        date: line.reportDate,
        jobLabel: [
          labels.get(line.projectId)?.code,
          labels.get(line.projectId)?.name ?? "Job",
        ]
          .filter(Boolean)
          .join(" · "),
        operatingHours: line.operatingHours,
        standbyHours: line.standbyHours,
      });
  }
  return {
    today,
    units,
    jobs,
    bookings,
    unbookedHours: [...unbooked.values()].sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
    conflicts: pairs
      .filter(pair => shown.has(pair.a.id) || shown.has(pair.b.id))
      .map(pair => ({
        a: publicBooking(pair.a, visible, labels),
        b: publicBooking(pair.b, visible, labels),
        from:
          pair.a.startDate > pair.b.startDate
            ? pair.a.startDate
            : pair.b.startDate,
        to: pair.a.endDate < pair.b.endDate ? pair.a.endDate : pair.b.endDate,
      })),
  };
}
function stale(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message:
      "This booking changed in another tab. Close the drawer, refresh, and reopen it before saving.",
  });
}
function assertVersion(booking: Booking, expected?: string) {
  if (!expected || booking.updatedAt.toISOString() !== expected) stale();
}
/** TIMESTAMP has one-second precision here: advance at least a full second on every edit. */
function nextVersion(booking: Booking) {
  return new Date(
    Math.max(
      Math.floor(Date.now() / 1000) * 1000,
      booking.updatedAt.getTime() + 1000
    )
  );
}
export async function saveBooking(ctx: Ctx, input: BookingInput) {
  const { visible } = await access(ctx);
  await requireJobModule(ctx, input.projectId, "project.edit");
  if (!visible.has(input.projectId)) throw new TRPCError({ code: "FORBIDDEN" });
  const d = await db();
  const [before] = input.id
    ? await d
        .select()
        .from(equipmentBookings)
        .where(eq(equipmentBookings.id, input.id))
        .limit(1)
    : [];
  if (input.id && !before)
    throw new TRPCError({ code: "NOT_FOUND", message: "Booking not found." });
  if (before) await requireJobModule(ctx, before.projectId, "project.edit");
  const result = await d.transaction(
    async tx => {
      // All calendar writes lock the permanent unit row first. This serializes empty-calendar
      // inserts as well as edits across server instances. Moving units locks both in ID order.
      const ids = [
        ...new Set([
          input.equipmentId,
          ...(before ? [before.equipmentId] : []),
        ]),
      ].sort((a, b) => a - b);
      const lockedUnits = await tx
        .select()
        .from(equipment)
        .where(inArray(equipment.id, ids))
        .orderBy(asc(equipment.id))
        .for("update");
      const unit = lockedUnits.find(row => row.id === input.equipmentId);
      if (!unit?.isActive)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Select an active equipment unit.",
        });
      const [current] = input.id
        ? await tx
            .select()
            .from(equipmentBookings)
            .where(eq(equipmentBookings.id, input.id))
            .limit(1)
            .for("update")
        : [];
      if (before) {
        if (
          !current ||
          current.equipmentId !== before.equipmentId ||
          current.projectId !== before.projectId
        )
          stale();
        assertVersion(current, input.expectedUpdatedAt);
        await requireJobModule(ctx, current.projectId, "project.edit");
      }
      const [job] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, input.projectId))
        .limit(1);
      if (!job)
        throw new TRPCError({ code: "NOT_FOUND", message: "Job not found." });
      if (input.taskId) {
        const [task] = await tx
          .select({ projectId: tasks.projectId })
          .from(tasks)
          .where(eq(tasks.id, input.taskId))
          .limit(1);
        if (!task || task.projectId !== input.projectId)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Sequence/task does not belong to this job.",
          });
      }
      const others = await tx
        .select()
        .from(equipmentBookings)
        .where(
          and(
            eq(equipmentBookings.equipmentId, input.equipmentId),
            lte(equipmentBookings.startDate, input.endDate),
            gte(equipmentBookings.endDate, input.startDate)
          )
        )
        .for("update");
      const conflicts = findBookingConflicts(input, others);
      const pids = [
        ...new Set(
          conflicts
            .filter(row => visible.has(row.projectId))
            .map(row => row.projectId)
        ),
      ];
      const labels = pids.length
        ? await tx
            .select({
              id: projects.id,
              name: projects.name,
              code: projects.code,
            })
            .from(projects)
            .where(inArray(projects.id, pids))
        : [];
      const safeConflicts = conflicts.map(row =>
        publicBooking(row, visible, new Map(labels.map(job => [job.id, job])))
      );
      if (conflicts.length && input.acknowledgeConflicts !== true)
        return {
          saved: false as const,
          id: input.id ?? null,
          conflicts: safeConflicts,
        };
      const values = {
        equipmentId: input.equipmentId,
        projectId: input.projectId,
        taskId: input.taskId ?? null,
        startDate: input.startDate,
        endDate: input.endDate,
        status: input.status,
        operator: input.operator || null,
        notes: input.notes || null,
      };
      let id = input.id;
      if (current) {
        const [updated] = await tx
          .update(equipmentBookings)
          .set({ ...values, updatedAt: nextVersion(current) })
          .where(
            and(
              eq(equipmentBookings.id, current.id),
              eq(equipmentBookings.updatedAt, current.updatedAt)
            )
          );
        if (updated.affectedRows !== 1) stale();
      } else {
        const [inserted] = await tx
          .insert(equipmentBookings)
          .values({ ...values, createdBy: ctx.user.id })
          .$returningId();
        id = inserted.id;
      }
      return { saved: true as const, id: id!, conflicts: safeConflicts };
    },
    { isolationLevel: "read committed" }
  );
  if (result.saved)
    await logActivity(ctx, {
      projectId: input.projectId,
      entityType: "equipmentBooking",
      entityId: result.id,
      action: input.id ? "update" : "create",
      summary: `${input.id ? "updated" : "booked"} equipment ${input.equipmentId}: ${input.startDate} to ${input.endDate}${result.conflicts.length ? " (conflicts acknowledged)" : ""}`,
    });
  return result;
}
export async function removeBooking(
  ctx: Ctx,
  input: { id: number; expectedUpdatedAt: string }
) {
  await access(ctx);
  const d = await db();
  const [before] = await d
    .select()
    .from(equipmentBookings)
    .where(eq(equipmentBookings.id, input.id))
    .limit(1);
  if (!before)
    throw new TRPCError({ code: "NOT_FOUND", message: "Booking not found." });
  await requireJobModule(ctx, before.projectId, "project.edit");
  await d.transaction(
    async tx => {
      await tx
        .select({ id: equipment.id })
        .from(equipment)
        .where(eq(equipment.id, before.equipmentId))
        .for("update");
      const [current] = await tx
        .select()
        .from(equipmentBookings)
        .where(eq(equipmentBookings.id, input.id))
        .limit(1)
        .for("update");
      if (
        !current ||
        current.equipmentId !== before.equipmentId ||
        current.projectId !== before.projectId
      )
        stale();
      await requireJobModule(ctx, current.projectId, "project.edit");
      assertVersion(current, input.expectedUpdatedAt);
      const [deleted] = await tx
        .delete(equipmentBookings)
        .where(
          and(
            eq(equipmentBookings.id, current.id),
            eq(equipmentBookings.updatedAt, current.updatedAt)
          )
        );
      if (deleted.affectedRows !== 1) stale();
    },
    { isolationLevel: "read committed" }
  );
  await logActivity(ctx, {
    projectId: before.projectId,
    entityType: "equipmentBooking",
    entityId: input.id,
    action: "delete",
    summary: `removed equipment booking ${input.id}`,
  });
  return { ok: true };
}
export async function bookingTasks(ctx: Ctx, projectId: number) {
  await requireJobModule(ctx, projectId);
  const d = await db();
  return d
    .select({
      id: tasks.id,
      name: tasks.name,
      kind: tasks.kind,
      wbs: tasks.wbs,
    })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(asc(tasks.sortOrder), asc(tasks.id));
}
