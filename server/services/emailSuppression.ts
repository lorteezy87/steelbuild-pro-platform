import { createHmac, timingSafeEqual } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";
import { controlEnabled, controlPool } from "../control/store";

/**
 * Addresses that must not be emailed again: a hard bounce (the mailbox does not exist or refuses mail)
 * or a spam complaint. Resend reports both through a signed webhook; sending to them again hurts the
 * domain's reputation, so every send checks this list first.
 *
 * The list lives in the control database (one list for every company), so it exists only with
 * CONTROL_DATABASE_URL. To let an address receive email again, delete its row:
 *   DELETE FROM email_suppressions WHERE email = 'name@example.com';
 */
export type SuppressionReason = "bounced" | "complained";

const normal = (email: string) => email.trim().toLowerCase();

/** True when the address must not be emailed. A failed lookup does not block mail. */
export async function isSuppressed(email: string): Promise<boolean> {
  if (!controlEnabled()) return false;
  try {
    const [rows] = await controlPool().query(
      "SELECT 1 FROM email_suppressions WHERE email = ? LIMIT 1",
      [normal(email)]
    );
    return (rows as unknown[]).length > 0;
  } catch (error) {
    console.error(
      "[mail] suppression lookup failed:",
      (error as { code?: string }).code ?? "error"
    );
    return false;
  }
}

export async function suppress(
  email: string,
  reason: SuppressionReason,
  detail?: string
) {
  await controlPool().query(
    `INSERT INTO email_suppressions (email, reason, detail, createdAt) VALUES (?, ?, ?, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE reason = VALUES(reason), detail = VALUES(detail)`,
    [normal(email).slice(0, 320), reason, detail?.slice(0, 200) ?? null]
  );
}

const TOLERANCE_SECONDS = 5 * 60;

/**
 * Resend signs webhooks the Svix way: HMAC-SHA256 over "id.timestamp.body" with the base64 secret
 * after "whsec_". The signature header can list several "v1,<base64>" values (during key rotation).
 */
export function verifyResendSignature(
  body: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  const one = (name: string) => {
    const value = headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const id = one("svix-id");
  const timestamp = one("svix-timestamp");
  const signatures = one("svix-signature");
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp))
    return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS)
    return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (!key.length) return false;
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(body)
    .digest();
  return signatures.split(" ").some(entry => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

type ResendEvent = {
  type?: string;
  data?: {
    to?: string[] | string;
    bounce?: { type?: string; subType?: string };
  };
};

/** What to record for one event, or null when the event changes nothing. */
export function suppressionFor(
  event: ResendEvent
): { emails: string[]; reason: SuppressionReason; detail?: string } | null {
  const to = event.data?.to;
  const emails = (Array.isArray(to) ? to : to ? [to] : []).filter(
    e => typeof e === "string" && e.includes("@")
  );
  if (!emails.length) return null;
  if (event.type === "email.complained")
    return { emails, reason: "complained" };
  if (event.type === "email.bounced") {
    const bounce = event.data?.bounce;
    // A temporary failure (mailbox full, server busy) is not a reason to stop for good.
    if (bounce?.type && /transient/i.test(bounce.type)) return null;
    return {
      emails,
      reason: "bounced",
      detail:
        [bounce?.type, bounce?.subType].filter(Boolean).join(" / ") ||
        undefined,
    };
  }
  return null;
}

export async function handleResendWebhook(req: Request, res: Response) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) return void res.status(404).end();
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!verifyResendSignature(body, req.headers, secret))
    return void res.status(400).json({ error: "Invalid signature" });
  let event: ResendEvent;
  try {
    event = JSON.parse(body.toString("utf8")) as ResendEvent;
  } catch {
    return void res.status(400).json({ error: "Invalid body" });
  }
  const change = suppressionFor(event);
  if (!change) return void res.json({ ok: true, ignored: true });
  try {
    for (const email of change.emails)
      await suppress(email, change.reason, change.detail);
    // Counts only: the address stays out of the log.
    console.log(
      JSON.stringify({
        event: "email_suppressed",
        reason: change.reason,
        count: change.emails.length,
      })
    );
    res.json({ ok: true });
  } catch (error) {
    console.error(
      "[mail] suppression write failed:",
      (error as { code?: string }).code ?? "error"
    );
    // A 5xx asks Resend to deliver again later.
    res.status(500).json({ error: "Could not record the event" });
  }
}

export function registerResendWebhook(app: Express) {
  app.post(
    "/api/email/resend/webhook",
    // The signature covers the exact bytes, so this route must see them before any JSON parser.
    express.raw({ type: "*/*", limit: "256kb" }),
    handleResendWebhook
  );
}
