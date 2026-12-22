import { createHmac, randomBytes } from "node:crypto";
import { ENV } from "../_core/env";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

// Keyed, so a stamp says nothing about masked values (a cost impact a viewer may not see cannot be guessed
// by hashing candidates). Derived from the company's session secret; a process without one uses a key of its
// own, which only means stamps from before a restart read as changed and the list is reloaded.
const fallbackKey = randomBytes(32);
const stampKey = () => {
  let secret = "";
  try {
    secret = ENV.cookieSecret;
  } catch {
    // No company in scope (tests, scripts).
  }
  return secret
    ? createHmac("sha256", secret).update("decision-stamp").digest()
    : fallbackKey;
};

/**
 * A short fingerprint of what a person was shown of one record (a time entry, an expense, a log item). The approval list sends
 * it with each row and the decision sends it back; a row changed in between (rejected, edited and
 * resubmitted by its owner) no longer matches and the whole decision is refused, so nobody approves hours
 * or dollars they did not see.
 */
export function decisionStamp(values: Record<string, unknown>): string {
  const ordered = Object.keys(values)
    .sort()
    .map(k => [
      k,
      values[k] instanceof Date
        ? (values[k] as Date).toISOString()
        : (values[k] ?? null),
    ]);
  return createHmac("sha256", stampKey())
    .update(JSON.stringify(ordered))
    .digest("base64url")
    .slice(0, 22);
}

export const seenRows = z
  .array(
    z.object({
      id: z.number().int().positive(),
      stamp: z.string().min(1).max(64),
    })
  )
  .max(5000);

export function assertDecidedAsSeen(
  rows: { id: number; stamp: string }[],
  seen: { id: number; stamp: string }[]
) {
  const shown = new Map(seen.map(s => [s.id, s.stamp]));
  const changed = rows.filter(r => shown.get(r.id) !== r.stamp).length;
  if (changed)
    throw new TRPCError({
      code: "CONFLICT",
      message: `${changed === 1 ? "One entry was" : `${changed} entries were`} changed after the list loaded. The list has been refreshed: check it and decide again.`,
    });
}

/** What an approver sees of a time entry. */
export const timeEntryStamp = (e: {
  projectId: number;
  taskId: number | null;
  timeCodeId: number | null;
  entryDate: string;
  hours: number;
  notes: string | null;
  userId: number;
}) =>
  decisionStamp({
    projectId: e.projectId,
    taskId: e.taskId,
    timeCodeId: e.timeCodeId,
    entryDate: e.entryDate,
    hours: e.hours,
    notes: e.notes,
    userId: e.userId,
  });

/** What an approver sees of an expense. */
export const expenseStamp = (e: {
  projectId: number;
  userId: number;
  expenseCodeId: number | null;
  expenseDate: string;
  description: string | null;
  vendor: string | null;
  amount: number;
  billable: boolean;
  costable: boolean;
  receiptUrl: string | null;
  quantity: number | null;
  unitRate: number | null;
  paidWith: string;
  noReceiptReason: string | null;
}) =>
  decisionStamp({
    projectId: e.projectId,
    userId: e.userId,
    expenseCodeId: e.expenseCodeId,
    expenseDate: e.expenseDate,
    description: e.description,
    vendor: e.vendor,
    amount: e.amount,
    billable: e.billable,
    costable: e.costable,
    receiptUrl: e.receiptUrl,
    quantity: e.quantity,
    unitRate: e.unitRate,
    paidWith: e.paidWith,
    noReceiptReason: e.noReceiptReason,
  });

const LOG_ITEM_FIELDS = [
  "projectId",
  "stateId",
  "title",
  "description",
  "priority",
  "assigneeId",
  "responsibleParty",
  "dueDate",
  "linkedTaskId",
  "linkedDeliveryId",
] as const;

/**
 * What a person sees of an RFI, submittal, change order or other log item: its own fields, its state and
 * its custom field values (a change order's amount lives there). Formula fields and derived columns (SLA
 * clocks, scores) are left out: they move with the calendar, not with anyone's edit.
 */
export function logItemStamp(
  item: Record<string, unknown>,
  values: Record<string, unknown>,
  defs: { key: string; fieldType: string }[]
) {
  return decisionStamp({
    ...Object.fromEntries(LOG_ITEM_FIELDS.map(k => [k, item[k] ?? null])),
    custom: Object.fromEntries(
      defs
        .filter(d => d.fieldType !== "formula")
        .map(d => [d.key, values[d.key] ?? null])
    ),
  });
}

export function assertItemAsSeen(current: string, seen: string) {
  if (current !== seen)
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "Someone changed this item after you opened it. Your edits are still on screen: copy anything you need, then reload and apply them again.",
    });
}
