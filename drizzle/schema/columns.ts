import { date, int, timestamp } from "drizzle-orm/mysql-core";

/** Column helpers shared by every table file. */
/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export const id = () => int("id").autoincrement().primaryKey();
export const createdAt = () => timestamp("createdAt").defaultNow().notNull();
export const updatedAt = () =>
  timestamp("updatedAt").defaultNow().onUpdateNow().notNull();
export const day = (name: string) => date(name, { mode: "string" });
