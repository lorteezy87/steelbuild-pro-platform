import { sql } from "drizzle-orm";
import { reportSchedules } from "../../../drizzle/schema";

/** Atomic even for two edits in the same MySQL timestamp second. Claims do not change it. */
export const scheduleEditRevision = sql<Date>`greatest(current_timestamp(), timestampadd(second, 1, ${reportSchedules.updatedAt}))`;
