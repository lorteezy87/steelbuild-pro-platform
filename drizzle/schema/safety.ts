import {
  index,
  int,
  json,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { JhaStep } from "../../shared/safety";
import { createdAt, day, id, updatedAt } from "./columns";
import { users } from "./organization";
import { projects, tasks } from "./jobs";

/**
 * A worker's training cards and certifications (shared/safety.ts CERT_KINDS) with their expiry. Organization-wide:
 * the card follows the person from job to job. Hard delete; the card is the record of truth, this is a copy.
 */
export const certifications = mysqlTable(
  "certifications",
  {
    id: id(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    name: varchar("name", { length: 128 }).default("").notNull(),
    number: varchar("number", { length: 64 }).default("").notNull(),
    issuer: varchar("issuer", { length: 128 }).default("").notNull(),
    issuedOn: day("issuedOn"),
    expiresOn: day("expiresOn"),
    createdBy: int("createdBy"),
    updatedBy: int("updatedBy"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("cert_user").on(t.userId), index("cert_expires").on(t.expiresOn)]
);

/**
 * A job hazard analysis (kind "jha") or toolbox talk ("toolbox") held on a job on one day. Draft until the
 * foreman marks it done; a done form is read-only. Crew sign-in is in safety_form_signatures.
 */
export const safetyForms = mysqlTable(
  "safety_forms",
  {
    id: id(),
    projectId: int("projectId")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    kind: varchar("kind", { length: 12 }).notNull(),
    formDate: day("formDate").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    taskId: int("taskId").references(() => tasks.id, { onDelete: "set null" }),
    location: varchar("location", { length: 160 }).default("").notNull(),
    notes: text("notes"),
    steps: json("steps").$type<JhaStep[]>().notNull(),
    ppe: json("ppe").$type<string[]>().notNull(),
    permits: json("permits").$type<string[]>().notNull(),
    stopWork: text("stopWork"),
    status: varchar("status", { length: 8 }).default("draft").notNull(),
    leaderId: int("leaderId"),
    createdBy: int("createdBy"),
    updatedBy: int("updatedBy"),
    completedAt: timestamp("completedAt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  t => [index("sf_project_date").on(t.projectId, t.formDate)]
);

/**
 * Who was there: a crew member from the register (userId) or a visitor from another trade (name only). signedAt is
 * when they acknowledged it, tapped on the foreman's phone; signedBy is the account that recorded it.
 */
export const safetyFormSignatures = mysqlTable(
  "safety_form_signatures",
  {
    id: id(),
    formId: int("formId")
      .notNull()
      .references(() => safetyForms.id, { onDelete: "cascade" }),
    userId: int("userId").references(() => users.id, { onDelete: "set null" }),
    name: varchar("name", { length: 128 }).notNull(),
    company: varchar("company", { length: 128 }).default("").notNull(),
    signedAt: timestamp("signedAt").defaultNow().notNull(),
    signedBy: int("signedBy"),
  },
  t => [
    index("sfs_form").on(t.formId),
    uniqueIndex("sfs_form_user").on(t.formId, t.userId),
  ]
);
