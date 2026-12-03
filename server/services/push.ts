import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import webpush from "web-push";
import { pushSubscriptions, users } from "../../drizzle/schema";
import { seal, unseal } from "../control/crypto";
import { controlEnabled, controlPool } from "../control/store";
import { db } from "../db";

/**
 * Push notifications to phones and browsers (Web Push). A device subscribes from Settings; from then on every
 * in-app notification for that person is also pushed to it, so a foreman's phone buzzes for an assignment or
 * an approval without the app being open.
 *
 * Messages go to the device maker's push service (Google, Apple, Mozilla, Microsoft), encrypted for the one
 * device. They are signed with the platform's key pair ("VAPID"): from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
 * when set, otherwise made once and kept sealed in the control database, so hosted companies need no setup.
 */
export type PushNote = { title: string; body?: string; link?: string };
type Keys = { publicKey: string; privateKey: string };

/**
 * Only real push services are ever called. A subscription's address comes from the browser, so without this
 * list a crafted "subscription" could make the server send requests to any address it liked.
 */
const PUSH_HOSTS =
  /^(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
export function allowedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.port &&
      PUSH_HOSTS.test(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export const endpointHash = (endpoint: string) =>
  createHash("sha256").update(endpoint).digest("hex");

let cached: Promise<Keys | null> | null = null;
/** Tests: forget the loaded key pair. */
export function resetPushKeys() {
  cached = null;
}

async function loadKeys(env: NodeJS.ProcessEnv): Promise<Keys | null> {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim(),
    privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (publicKey && privateKey) return { publicKey, privateKey };
  if (!controlEnabled()) return null;
  const pool = controlPool();
  const read = async () => {
    const [rows] = await pool.query(
      "SELECT sealedValue FROM platform_settings WHERE name = 'vapid' LIMIT 1"
    );
    const row = (rows as { sealedValue: string }[])[0];
    return row ? unseal<Keys>(row.sealedValue) : null;
  };
  const existing = await read();
  if (existing) return existing;
  // Two replicas can start together: the first insert wins and both then read the same pair.
  await pool.query(
    "INSERT IGNORE INTO platform_settings (name, sealedValue, createdAt) VALUES ('vapid', ?, UTC_TIMESTAMP())",
    [seal(webpush.generateVAPIDKeys())]
  );
  return read();
}

export function pushKeys(env: NodeJS.ProcessEnv = process.env) {
  cached ??= loadKeys(env).catch(error => {
    cached = null;
    console.error(
      "[push] keys unavailable:",
      (error as { code?: string }).code ?? "error"
    );
    return null;
  });
  return cached;
}

export async function pushPublicKey() {
  return (await pushKeys())?.publicKey ?? null;
}

type Sender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  keys: Keys
) => Promise<unknown>;
const realSender: Sender = (subscription, payload, keys) =>
  webpush.sendNotification(subscription, payload, {
    TTL: 24 * 60 * 60,
    timeout: 10_000,
    urgency: "normal",
    vapidDetails: {
      subject:
        process.env.VAPID_SUBJECT?.trim() || "https://steelbuild-pro.com",
      ...keys,
    },
  });
let sender = realSender;
/** Test hook: replace the network send; pass null to restore it. */
export function setPushSender(replacement: Sender | null) {
  sender = replacement ?? realSender;
}

/** Only an in-app path may be opened from a notification. */
const safeLink = (link?: string) =>
  link && /^\/(?!\/)[^\s\\]*$/.test(link) ? link.slice(0, 500) : "/";

/** Push one note to every subscribed device of these people. Returns how many devices accepted it. */
export async function sendPush(userIds: number[], note: PushNote) {
  if (!userIds.length) return 0;
  const keys = await pushKeys();
  if (!keys) return 0;
  const d = await db();
  // A deactivated person's phone gets nothing, even if it is still subscribed.
  const active = await d
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, userIds), eq(users.isActive, true)));
  if (!active.length) return 0;
  const devices = await d
    .select()
    .from(pushSubscriptions)
    .where(
      inArray(
        pushSubscriptions.userId,
        active.map(u => u.id)
      )
    );
  if (!devices.length) return 0;
  const payload = JSON.stringify({
    title: note.title.slice(0, 120),
    body: (note.body ?? "").slice(0, 300),
    link: safeLink(note.link),
  });
  let sent = 0;
  await Promise.all(
    devices.map(async device => {
      if (!allowedPushEndpoint(device.endpoint)) return;
      try {
        await sender(
          {
            endpoint: device.endpoint,
            keys: { p256dh: device.p256dh, auth: device.auth },
          },
          payload,
          keys
        );
        sent++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        // 404 / 410: the device unsubscribed or the app was removed. Forget it.
        if (status === 404 || status === 410)
          await d
            .delete(pushSubscriptions)
            .where(eq(pushSubscriptions.id, device.id));
        else
          console.error(
            "[push] send failed:",
            status ?? (error as { code?: string }).code ?? "error"
          );
      }
    })
  );
  return sent;
}

let pending = new Set<Promise<unknown>>();
/** Send after the current request finishes; the company context carries over. */
export function queuePush(userIds: number[], note: PushNote) {
  if (!userIds.length) return;
  const job: Promise<unknown> = new Promise<void>(resolve =>
    setImmediate(resolve)
  )
    .then(() => sendPush(userIds, note))
    .catch(error =>
      console.error("[push] failed:", (error as Error)?.name ?? "error")
    )
    .finally(() => pending.delete(job));
  pending.add(job);
}

/** Tests and graceful shutdown: wait for queued pushes. */
export async function flushPush() {
  while (pending.size) await Promise.all([...pending]);
  pending = new Set();
}
