import { ConnectError } from "../connect/oauth";
import { microsoftTestBase } from "../connect/providers";

/**
 * Calls to Microsoft Graph on a signed-in person's behalf. Every request goes to Graph's own address;
 * ids and search text are sent as path segments or query values, never as part of a URL to follow.
 */
type Fetch = typeof fetch;
let graphFetch: Fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for Graph calls; pass null to restore it. */
export function setGraphFetch(replacement: Fetch | null) {
  graphFetch = replacement ?? ((...args) => fetch(...args));
}

export const GRAPH = "https://graph.microsoft.com/v1.0";
/** Graph itself, except in the local edition's end-to-end check (see providers.ts). */
const graphBase = () => {
  const standIn = microsoftTestBase();
  return standIn ? `${standIn}/graph/v1.0` : GRAPH;
};
const TIMEOUT = 30_000;
/** Graph ids are opaque but never contain a slash, a query or a fragment. */
const ID = /^[A-Za-z0-9!_\-=.+%]{1,512}$/;
export function graphId(value: string) {
  if (!ID.test(value)) throw new ConnectError("That item is not valid.", 400);
  return encodeURIComponent(value);
}

function refusal(status: number): ConnectError {
  return new ConnectError(
    status === 401
      ? "The Microsoft 365 sign-in has expired. Connect to Microsoft 365 again."
      : status === 403
        ? "Your Microsoft 365 account does not allow this. Your organization's administrator may need to approve SteelBuild Pro."
        : status === 404
          ? "Microsoft 365 could not find this. It may have been moved or deleted."
          : status === 429
            ? "Microsoft 365 is limiting requests right now. Try again in a few minutes."
            : `Microsoft 365 returned an error (${status}).`,
    status
  );
}

async function send(
  accessToken: string,
  method: string,
  path: string,
  options: {
    query?: Record<string, string>;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const url = new URL(`${graphBase()}${path}`);
  for (const [k, v] of Object.entries(options.query ?? {}))
    url.searchParams.set(k, v);
  const res = await graphFetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(options.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
      ...options.headers,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw refusal(res.status);
  return res;
}

export async function graphGet<T>(
  accessToken: string,
  path: string,
  query?: Record<string, string>,
  headers?: Record<string, string>
): Promise<T> {
  return (await (
    await send(accessToken, "GET", path, { query, headers })
  ).json()) as T;
}

export async function graphWrite<T>(
  accessToken: string,
  method: "POST" | "PATCH",
  path: string,
  body: unknown
): Promise<T> {
  return (await (await send(accessToken, method, path, { body })).json()) as T;
}

/** Delete. Something already gone is not an error. */
export async function graphDelete(accessToken: string, path: string) {
  try {
    await send(accessToken, "DELETE", path);
  } catch (error) {
    if (error instanceof ConnectError && error.status === 404) return;
    throw error;
  }
}

/** The bytes of a file or a message, refused past the limit before or while they arrive. */
export async function graphBytes(
  accessToken: string,
  path: string,
  maxBytes: number
): Promise<Buffer> {
  const res = await send(accessToken, "GET", path);
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes)
    throw new ConnectError("File is larger than 25 MB", 413);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > maxBytes)
    throw new ConnectError("File is larger than 25 MB", 413);
  return bytes;
}
