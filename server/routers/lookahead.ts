import { z } from "zod";
import { validLookaheadDay } from "@shared/lookahead";
import { protectedProcedure, router } from "../_core/trpc";
import { loadLookahead } from "../services/lookahead";
import { zId } from "./_util";
export const lookaheadRouter = router({
  get: protectedProcedure
    .input(
      z.object({
        projectIds: z.array(zId).max(500).optional(),
        from: z
          .string()
          .refine(validLookaheadDay, "Use a valid YYYY-MM-DD date")
          .optional(),
        weekStart: z.enum(["sun", "mon"]).optional(),
        foreman: zId.optional(),
      })
    )
    .query(({ ctx, input }) => loadLookahead(ctx, input)),
});
