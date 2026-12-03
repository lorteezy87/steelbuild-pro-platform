import { postWebhook } from "./target";
import { scheduleDeliveryAfterCommit } from "./queue";
import { claimDelivery, finishDelivery, dueWebhook } from "./lease";
export { MAX_ATTEMPTS } from "./lease";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { webhookDeliveries, webhooks } from "../../drizzle/schema";
import { db } from "../db";
import { sweepAllowed } from "../billing/entitlements";

/**
 * Outbound webhooks.
 *
 * Signature = hex(HMAC-SHA256(secret, `${timestamp}.${body}`)).
 * Headers: X-SteelBuild-Timestamp, X-SteelBuild-Signature, X-SteelBuild-Delivery-Id, X-SteelBuild-Event.
 * Failed deliveries retry with exponential backoff (1, 4, 16, 64 min) up to 5 attempts.
 */

export function signPayload(
  secret: string,
  timestamp: string,
  body: string
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
}

export function verifySignature(
  secret: string,
  timestamp: string,
  body: string,
  signature: string
): boolean {
  const expected = Buffer.from(signPayload(secret, timestamp, body), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function enqueueEvent(event: string, data: unknown) {
  // Webhooks are part of the Integrations module: a plan without it (or a lapsed company) sends none,
  // even for hooks set up during a trial.
  if (!sweepAllowed("integrations")) return;
  const d = await db();
  const hooks = await d
    .select()
    .from(webhooks)
    .where(eq(webhooks.isActive, true));
  const targets = hooks.filter(
    h => (h.events ?? []).includes(event) || (h.events ?? []).includes("*")
  );
  for (const h of targets) {
    const deliveryId = randomUUID();
    const payload = {
      event,
      deliveryId,
      occurredAt: new Date().toISOString(),
      data,
    };
    const res = await d.insert(webhookDeliveries).values({
      webhookId: h.id,
      deliveryId,
      event,
      payload,
      status: "pending",
      attempts: 0,
      nextAttemptAt: sql`CURRENT_TIMESTAMP`,
    });
    const insertId = Number(
      (res as unknown as [{ insertId: number }])[0].insertId
    );
    await scheduleDeliveryAfterCommit(() => attemptDelivery(insertId));
  }
}

export async function attemptDelivery(deliveryRowId: number, reset = false) {
  const d = await db();
  const row = await claimDelivery(d, deliveryRowId, reset);
  if (!row || !row.claimToken) return;
  const [hook] = await d
    .select()
    .from(webhooks)
    .where(eq(webhooks.id, row.webhookId))
    .limit(1);
  if (!hook || !hook.isActive) {
    await finishDelivery(
      d,
      row.id,
      row.claimToken,
      row.attempts,
      null,
      "Webhook is missing or inactive"
    );
    return;
  }
  const body = JSON.stringify(row.payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = signPayload(hook.secret, timestamp, body);
  let code: number | null = null;
  let text = "";
  try {
    const resp = await postWebhook(
      hook.url,
      {
        "Content-Type": "application/json",
        "User-Agent": "SteelBuild-Pro-Webhooks/1.0",
        "X-SteelBuild-Timestamp": timestamp,
        "X-SteelBuild-Signature": signature,
        "X-SteelBuild-Delivery-Id": row.deliveryId,
        "X-SteelBuild-Event": row.event,
      },
      body
    );
    code = resp.status;
    text = resp.text;
  } catch (e) {
    text = e instanceof Error ? e.message.slice(0, 1000) : "Request failed";
  }
  // A lost lease cannot acknowledge another worker's claim. Delivery is at-least-once:
  // receivers must deduplicate the stable delivery ID after ambiguous remote outcomes.
  await finishDelivery(d, row.id, row.claimToken, row.attempts, code, text);
}
export async function retryDueDeliveries() {
  const d = await db();
  const due = await d
    .select({ id: webhookDeliveries.id })
    .from(webhookDeliveries)
    .where(dueWebhook)
    .limit(50);
  for (const r of due) await attemptDelivery(r.id);
}
