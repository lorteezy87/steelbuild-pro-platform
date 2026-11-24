import { z } from "zod";
import {
  BOOKING_STATUSES,
  EQUIPMENT_TYPES,
  isPlainDay,
} from "@shared/equipmentCal";
import { protectedProcedure, router } from "../_core/trpc";
import {
  bookingTasks,
  calendar,
  removeBooking,
  saveBooking,
} from "../services/equipmentCal";
import { zId, zText } from "./_util";
const day = z.string().refine(isPlainDay, "Use a valid YYYY-MM-DD date");
export const equipmentCalRouter = router({
  calendar: protectedProcedure
    .input(
      z
        .object({
          from: day,
          to: day,
          equipmentType: z.enum(EQUIPMENT_TYPES).optional(),
          projectId: zId.optional(),
          includeCancelled: z.boolean().default(false),
        })
        .refine(
          input => input.from <= input.to,
          "Range end must follow range start"
        )
        .refine(
          input =>
            Date.parse(input.to) - Date.parse(input.from) <= 55 * 86_400_000,
          "Choose no more than eight weeks"
        )
    )
    .query(({ ctx, input }) => calendar(ctx, input)),
  tasks: protectedProcedure
    .input(z.object({ projectId: zId }))
    .query(({ ctx, input }) => bookingTasks(ctx, input.projectId)),
  save: protectedProcedure
    .input(
      z
        .object({
          id: zId.optional(),
          equipmentId: zId,
          projectId: zId,
          taskId: zId.nullable().optional(),
          startDate: day,
          endDate: day,
          status: z.enum(BOOKING_STATUSES).default("planned"),
          operator: zText(200).nullable().optional(),
          notes: zText(1000).nullable().optional(),
          expectedUpdatedAt: z.string().datetime().optional(),
          acknowledgeConflicts: z.boolean().default(false),
        })
        .refine(
          input => input.startDate <= input.endDate,
          "End date must be on or after start date"
        )
        .refine(
          input =>
            Date.parse(input.endDate) - Date.parse(input.startDate) <=
            5 * 366 * 86_400_000,
          "A booking may span at most five years"
        )
        .refine(
          input => !input.id || !!input.expectedUpdatedAt,
          "A version is required when editing a booking"
        )
    )
    .mutation(({ ctx, input }) => saveBooking(ctx, input)),
  remove: protectedProcedure
    .input(z.object({ id: zId, expectedUpdatedAt: z.string().datetime() }))
    .mutation(({ ctx, input }) => removeBooking(ctx, input)),
});
