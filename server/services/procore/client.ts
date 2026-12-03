import type { ProcoreConfig } from "./config";

type Fetch = typeof fetch;
let procoreFetch: Fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for Procore calls; pass null to restore it. */
export function setProcoreFetch(replacement: Fetch | null) {
  procoreFetch = replacement ?? ((...args) => fetch(...args));
}

export type ProcoreTokens = {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
};

export class ProcoreError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

const TIMEOUT = 20_000;

async function tokenRequest(
  config: ProcoreConfig,
  body: Record<string, string>
): Promise<ProcoreTokens> {
  const res = await procoreFetch(`${config.loginBase}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      ...body,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    // Only OAuth's short error name is read (invalid_client, invalid_grant). The rest of the body is never
    // logged or shown: it can echo the code or a token.
    const named = await res
      .json()
      .then(b => (b as { error?: unknown }).error)
      .catch(() => null);
    const reason =
      typeof named === "string" && /^[a-z_]{1,40}$/.test(named) ? named : "";
    console.warn(
      `[procore] token request refused: ${res.status} ${reason || "unnamed"} (${body.grant_type})`
    );
    throw new ProcoreError(
      reason === "invalid_client"
        ? "Procore does not recognize this server's client ID and secret. The Procore credentials on the server need correcting."
        : reason === "invalid_grant"
          ? "Procore's sign-in code was not accepted: it expired or was already used. Connect to Procore again."
          : res.status === 400 || res.status === 401
            ? "Procore did not accept the sign-in. Connect to Procore again."
            : `Procore sign-in is not answering (${res.status}).`,
      res.status
    );
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  if (!data.access_token || !data.refresh_token)
    throw new ProcoreError("Procore returned an incomplete sign-in.", 502);
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 5400) * 1000,
  };
}

export const exchangeCode = (config: ProcoreConfig, code: string) =>
  tokenRequest(config, { grant_type: "authorization_code", code });

export const refreshTokens = (config: ProcoreConfig, refreshToken: string) =>
  tokenRequest(config, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

/** Tell Procore to forget a sign-in. Best effort: the local copy is removed either way. */
export async function revokeToken(config: ProcoreConfig, token: string) {
  await procoreFetch(`${config.loginBase}/oauth/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(() => undefined);
}

export function authorizeUrl(config: ProcoreConfig, state: string) {
  const url = new URL(`${config.loginBase}/oauth/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

const PER_PAGE = 100;
/** A project with more than this many records of one kind is cut off, and says so. */
export const MAX_PAGES = 50;

/** Read-only. This module makes GET requests only: nothing in SteelBuild Pro writes to Procore. */
export async function procoreGet<T>(
  config: ProcoreConfig,
  accessToken: string,
  path: string,
  options: { companyId?: number; query?: Record<string, string> } = {}
): Promise<T> {
  const url = new URL(`${config.apiBase}${path}`);
  for (const [k, v] of Object.entries(options.query ?? {}))
    url.searchParams.set(k, v);
  const res = await procoreFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(options.companyId
        ? { "Procore-Company-Id": String(options.companyId) }
        : {}),
    },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok)
    throw new ProcoreError(
      res.status === 401
        ? "The Procore sign-in has expired. Connect to Procore again."
        : res.status === 403
          ? "Your Procore account does not have access to this."
          : res.status === 404
            ? "Procore could not find this. It may have been removed, or the tool is not turned on for the project."
            : res.status === 429
              ? "Procore is limiting requests right now. Try again in a few minutes."
              : `Procore returned an error (${res.status}).`,
      res.status
    );
  return (await res.json()) as T;
}

export async function procoreList<T>(
  config: ProcoreConfig,
  accessToken: string,
  path: string,
  options: { companyId?: number; query?: Record<string, string> } = {}
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await procoreGet<T[]>(config, accessToken, path, {
      ...options,
      query: {
        ...options.query,
        page: String(page),
        per_page: String(PER_PAGE),
      },
    });
    if (!Array.isArray(batch)) break;
    rows.push(...batch);
    if (batch.length < PER_PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}
