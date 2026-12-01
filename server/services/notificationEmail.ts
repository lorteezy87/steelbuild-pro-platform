import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  NOTIFY_EVENTS,
  NOTIFY_EVENT_KEYS,
  wantsEmail,
  type NotifyEvent,
} from "@shared/prefs";
import { users } from "../../drizzle/schema";
import { getSetting } from "../bootstrap";
import { ENV } from "../_core/env";
import { db } from "../db";
import { publicOrigin } from "../local";
import { primaryHost } from "../platform/primaryHost";
import { currentTenant, sharedHosting } from "../tenancy";
import { escapeHtml, mailEnabled, sendMail } from "./mail";
import { loadPrefsFor } from "./prefs";

/**
 * Email copies of in-app notifications. Everyone in a company receives them at whatever address is
 * on their user record (any provider: company domain, Gmail, Outlook), under the same per-person
 * category switches as the app plus an email switch per category. Sent after the notification is
 * saved and never blocks or fails the action that caused it.
 */

export type Actor = { id: number; name: string | null; email?: string | null };
type Note = { title: string; body?: string; link?: string };

/** The kinds an unsubscribe link can turn off: one category, or the daily digest. */
export type EmailTopic = NotifyEvent | "digest";
const TOPICS = [...NOTIFY_EVENT_KEYS, "digest"] as readonly string[];

const b64 = (value: string) => Buffer.from(value).toString("base64url");
const sign = (payload: string, secret: string) =>
  createHmac("sha256", secret)
    .update(`unsubscribe:${payload}`)
    .digest("base64url");

/** A link token that turns off one email topic for one person. Signed with the company's session secret. */
export function unsubscribeToken(
  userId: number,
  topic: EmailTopic,
  secret = ENV.cookieSecret
): string | null {
  if (!secret) return null;
  const payload = b64(`${userId}.${topic}`);
  return `${payload}.${sign(payload, secret)}`;
}

export function readUnsubscribeToken(
  token: string,
  secret = ENV.cookieSecret
): { userId: number; topic: EmailTopic } | null {
  const [payload, mac] = String(token).split(".");
  if (!payload || !mac || !secret) return null;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return null;
  const [id, topic] = Buffer.from(payload, "base64url").toString().split(".");
  const userId = Number(id);
  if (!Number.isInteger(userId) || userId <= 0 || !TOPICS.includes(topic))
    return null;
  return { userId, topic: topic as EmailTopic };
}

/** This company's address for links in email, or null when it cannot be known. */
export function appOrigin(): string | null {
  if (sharedHosting()) {
    const tenant = currentTenant();
    return tenant?.hosts.length ? `https://${primaryHost(tenant.hosts)}` : null;
  }
  return publicOrigin();
}

const label = (topic: EmailTopic) =>
  topic === "digest"
    ? "Daily digest"
    : (NOTIFY_EVENTS.find(e => e.key === topic)?.label ?? "Updates");

/** Build one message. Pure, so the wording is tested without a mail provider. */
export function composeNotificationEmail(input: {
  to: string;
  note: Note;
  topic: EmailTopic;
  company: string;
  actor?: Actor | null;
  origin: string | null;
  unsubscribe: string | null;
}) {
  const { note, topic, company, actor, origin } = input;
  const link =
    origin && note.link?.startsWith("/") && !note.link.startsWith("//")
      ? `${origin}${note.link}`
      : null;
  const settings = origin ? `${origin}/settings?notifications=1` : null;
  const unsubscribe =
    origin && input.unsubscribe
      ? `${origin}/api/email/unsubscribe?t=${encodeURIComponent(input.unsubscribe)}`
      : null;
  const why = `You get this because ${label(topic)} email is on for you at ${company}.`;
  const text = [
    note.title,
    note.body ? `\n${note.body}` : "",
    link ? `\nOpen in SteelBuild Pro: ${link}` : "",
    "\n--",
    why,
    unsubscribe ? `Stop these emails: ${unsubscribe}` : "",
    settings ? `All email settings: ${settings}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#1d2125;max-width:560px">
<p style="font-size:17px;font-weight:bold;margin:0 0 10px">${escapeHtml(note.title)}</p>
${note.body ? `<p style="white-space:pre-line;margin:0 0 14px">${escapeHtml(note.body)}</p>` : ""}
${link ? `<p style="margin:0 0 18px"><a href="${escapeHtml(link)}" style="background:#1d2125;color:#ffffff;padding:9px 14px;border-radius:4px;text-decoration:none;display:inline-block">Open in SteelBuild Pro</a></p>` : ""}
<p style="font-size:12px;color:#5f6b73;border-top:1px solid #d9dee2;padding-top:10px;margin:0">${escapeHtml(why)}${unsubscribe ? ` <a href="${escapeHtml(unsubscribe)}" style="color:#5f6b73">Stop these emails</a>.` : ""}${settings ? ` <a href="${escapeHtml(settings)}" style="color:#5f6b73">Email settings</a>.` : ""}</p>
</div>`;
  return {
    to: input.to,
    subject: `${company}: ${note.title}`.slice(0, 200),
    text,
    html,
    fromName: `${actor?.name?.trim() || company} via SteelBuild Pro`,
    replyTo: actor?.email ?? undefined,
    unsubscribeUrl: unsubscribe ?? undefined,
  };
}

async function companyName() {
  const org = await getSetting<{ name?: string }>("org", {});
  return org.name?.trim() || "SteelBuild Pro";
}

/**
 * Email the people a notification just reached, when email is set up and their settings allow.
 * Returns how many were sent. One bad address never stops the rest.
 */
export async function emailNotification(
  userIds: number[],
  note: Note,
  topic: EmailTopic,
  actor?: Actor | null
): Promise<number> {
  if (!userIds.length || !mailEnabled()) return 0;
  const d = await db();
  const people = await d
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(inArray(users.id, userIds), eq(users.isActive, true)));
  const prefs = await loadPrefsFor(people.map(p => p.id));
  const company = await companyName();
  const origin = appOrigin();
  let sent = 0;
  for (const person of people) {
    const email = person.email?.trim();
    if (!email || !email.includes("@")) continue;
    const p = prefs.get(person.id);
    if (
      topic === "digest"
        ? !p?.notifications.emailDigest
        : p && !wantsEmail(p, topic)
    )
      continue;
    try {
      await sendMail(
        composeNotificationEmail({
          to: email,
          note,
          topic,
          company,
          actor: actor?.id === person.id ? null : actor,
          origin,
          unsubscribe: unsubscribeToken(person.id, topic),
        })
      );
      sent++;
    } catch (error) {
      // The provider's message can echo the address; log the kind of failure only.
      console.error(
        "[mail] notification email failed:",
        (error as { code?: string }).code ?? "send error"
      );
    }
  }
  return sent;
}

let pending = new Set<Promise<unknown>>();
/** Send after the current request finishes; the company context carries over. */
export function queueNotificationEmail(
  userIds: number[],
  note: Note,
  topic: EmailTopic,
  actor?: Actor | null
) {
  if (!userIds.length || !mailEnabled()) return;
  const job: Promise<unknown> = new Promise<void>(resolve =>
    setImmediate(resolve)
  )
    .then(() => emailNotification(userIds, note, topic, actor))
    .catch(error =>
      console.error(
        "[mail] notification email failed:",
        (error as Error)?.name ?? "error"
      )
    )
    .finally(() => pending.delete(job));
  pending.add(job);
}

/** Tests and graceful shutdown: wait for queued emails. */
export async function flushNotificationEmail() {
  while (pending.size) await Promise.all([...pending]);
  pending = new Set();
}
