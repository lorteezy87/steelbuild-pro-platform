import { ConnectError } from "../connect/oauth";
import { providerTestBase } from "../connect/providers";

/**
 * Calls to Google on a signed-in person's behalf. Every request goes to Google's own addresses; ids
 * are sent as encoded path segments, never as part of a URL to follow.
 */
type Fetch = typeof fetch;
let googleFetch: Fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for Google calls; pass null to restore it. */
export function setGoogleFetch(replacement: Fetch | null) {
  googleFetch = replacement ?? ((...args) => fetch(...args));
}

export const GOOGLE_CALENDAR = "https://www.googleapis.com/calendar/v3";
export const GOOGLE_USERINFO =
  "https://openidconnect.googleapis.com/v1/userinfo";
export const GOOGLE_REVOKE = "https://oauth2.googleapis.com/revoke";
/** Google itself, except in the local edition's end-to-end check (see providers.ts). */
const address = (real: string, standInPath: string) => {
  const standIn = providerTestBase("google");
  return standIn ? `${standIn}${standInPath}` : real;
};
const TIMEOUT = 30_000;
/** Calendar and event ids: letters, digits and a few marks; never a slash, a query or a fragment. */
const ID = /^[A-Za-z0-9_\-.@#]{1,255}$/;
export function googleId(value: string) {
  if (!ID.test(value)) throw new ConnectError("That item is not valid.", 400);
  return encodeURIComponent(value);
}

function refusal(status: number): ConnectError {
  return new ConnectError(
    status === 401
      ? "The Google sign-in has expired. Connect to Google Calendar again."
      : status === 403
        ? "Your Google account does not allow this. Your organization's administrator may need to approve SteelBuild Pro."
        : status === 404 || status === 410
          ? "Google Calendar could not find this. It may have been deleted."
          : status === 429
            ? "Google is limiting requests right now. Try again in a few minutes."
            : `Google returned an error (${status}).`,
    // Google answers 410 for an entry that was deleted; callers treat it as not found.
    status === 410 ? 404 : status
  );
}

async function send(
  accessToken: string,
  method: string,
  url: string,
  body?: unknown
) {
  const res = await googleFetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw refusal(res.status);
  return res;
}

const calendarUrl = (path: string) =>
  `${address(GOOGLE_CALENDAR, "/calendar/v3")}${path}`;

export async function calendarGet<T>(accessToken: string, path: string) {
  return (await (
    await send(accessToken, "GET", calendarUrl(path))
  ).json()) as T;
}

export async function calendarWrite<T>(
  accessToken: string,
  method: "POST" | "PATCH",
  path: string,
  body: unknown
) {
  return (await (
    await send(accessToken, method, calendarUrl(path), body)
  ).json()) as T;
}

/** Delete. Something already gone is not an error. */
export async function calendarDelete(accessToken: string, path: string) {
  try {
    await send(accessToken, "DELETE", calendarUrl(path));
  } catch (error) {
    if (error instanceof ConnectError && error.status === 404) return;
    throw error;
  }
}

/** The email address of the account that signed in. */
export async function googleAccount(accessToken: string) {
  const me = (await (
    await send(accessToken, "GET", address(GOOGLE_USERINFO, "/userinfo"))
  ).json()) as { email?: unknown };
  return typeof me.email === "string" ? me.email.slice(0, 320) : null;
}

/** Ask Google to end a sign-in. Best effort: the stored copy is destroyed either way. */
export async function googleRevoke(refreshToken: string) {
  await googleFetch(address(GOOGLE_REVOKE, "/revoke"), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}
