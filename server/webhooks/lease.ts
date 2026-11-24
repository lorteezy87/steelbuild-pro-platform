import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { webhookDeliveries } from "../../drizzle/schema";
import type { Db } from "../db";

export const MAX_ATTEMPTS = 5;
export const WEBHOOK_LEASE_SECONDS = 120;
// Database time is authoritative across workers. A missing lease on legacy rows is unowned.
const available = sql`(${webhookDeliveries.leaseExpiresAt} IS NULL OR ${webhookDeliveries.leaseExpiresAt} <= CURRENT_TIMESTAMP)`;
export const dueWebhook = and(
  eq(webhookDeliveries.status, "pending"),
  available,
  sql`(${webhookDeliveries.nextAttemptAt} IS NULL OR ${webhookDeliveries.nextAttemptAt} <= CURRENT_TIMESTAMP)`
);

export async function claimDelivery(d: Db, id: number, reset = false) {
  if (reset) {
    // Retrying a terminal delivery is explicit. Never reset a pending or live claim.
    await d
      .update(webhookDeliveries)
      .set({
        status: "pending",
        attempts: 0,
        nextAttemptAt: sql`CURRENT_TIMESTAMP`,
        claimToken: null,
        leaseExpiresAt: null,
        claimedAt: null,
      })
      .where(
        and(
          eq(webhookDeliveries.id, id),
          available,
          sql`${webhookDeliveries.status} IN ('failed', 'success')`
        )
      );
  }
  // A crashed final attempt must eventually become visible as a dead letter.
  await d
    .update(webhookDeliveries)
    .set({
      status: "failed",
      nextAttemptAt: null,
      claimToken: null,
      leaseExpiresAt: null,
      responseBody:
        "Attempt budget exhausted after worker lease expired; remote outcome may be unknown",
    })
    .where(
      and(
        eq(webhookDeliveries.id, id),
        dueWebhook,
        sql`${webhookDeliveries.attempts} >= ${MAX_ATTEMPTS}`
      )
    );
  const token = randomUUID();
  const result = await d
    .update(webhookDeliveries)
    .set({
      claimToken: token,
      claimedAt: sql`CURRENT_TIMESTAMP`,
      leaseExpiresAt: sql`DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${WEBHOOK_LEASE_SECONDS} SECOND)`,
      attempts: sql`${webhookDeliveries.attempts} + 1`,
    })
    .where(
      and(
        eq(webhookDeliveries.id, id),
        dueWebhook,
        sql`${webhookDeliveries.attempts} < ${MAX_ATTEMPTS}`
      )
    );
  if (!result[0].affectedRows) return null;
  const [row] = await d
    .select()
    .from(webhookDeliveries)
    .where(
      and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.claimToken, token))
    )
    .limit(1);
  return row ?? null;
}

export async function finishDelivery(
  d: Db,
  id: number,
  token: string,
  attempts: number,
  code: number | null,
  text: string
) {
  const ok = code !== null && code >= 200 && code < 300;
  const done = ok || attempts >= MAX_ATTEMPTS;
  const result = await d
    .update(webhookDeliveries)
    .set({
      responseCode: code,
      responseBody: text.slice(0, 1000),
      status: ok ? "success" : done ? "failed" : "pending",
      claimToken: null,
      leaseExpiresAt: null,
      nextAttemptAt: done
        ? null
        : sql`DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${4 ** (attempts - 1) * 60} SECOND)`,
    })
    .where(
      and(
        eq(webhookDeliveries.id, id),
        eq(webhookDeliveries.status, "pending"),
        eq(webhookDeliveries.claimToken, token),
        sql`${webhookDeliveries.leaseExpiresAt} > CURRENT_TIMESTAMP`
      )
    );
  return result[0].affectedRows === 1;
}
