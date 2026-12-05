import { createHash, randomBytes } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { oauthConnections, oauthStates } from "../../../drizzle/schema";
import { seal, unseal } from "../../control/crypto";
import { db } from "../../db";
import type { ProviderConfig, ProviderKey } from "./providers";

/**
 * Sign-in to an outside service on a person's behalf (OAuth 2.0 authorization code with PKCE), and the
 * safekeeping of what comes back. Shared by every service in providers.ts.
 */
type Fetch = typeof fetch;
let connectFetch: Fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for sign-in and token calls; pass null to restore it. */
export function setConnectFetch(replacement: Fetch | null) {
  connectFetch = replacement ?? ((...args) => fetch(...args));
}

export type Tokens = {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
};

export class ConnectError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

const TIMEOUT = 20_000;
export const STATE_MINUTES = 10;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** Start a sign-in: remembers who started it and returns the address for the browser to open. */
export async function beginSignIn(
  config: ProviderConfig,
  userId: number,
  company: string | null
) {
  const d = await db();
  await d
    .delete(oauthStates)
    .where(
      lt(oauthStates.createdAt, new Date(Date.now() - STATE_MINUTES * 60_000))
    );
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  await d.insert(oauthStates).values({
    userId,
    provider: config.key,
    stateHash: hash(nonce),
    sealedVerifier: seal(verifier),
    // Stamped by the same clock that later judges the ten minutes.
    createdAt: new Date(),
  });
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scopes.join(" "));
  url.searchParams.set("state", company ? `${company}.${nonce}` : nonce);
  url.searchParams.set(
    "code_challenge",
    createHash("sha256").update(verifier).digest("base64url")
  );
  url.searchParams.set("code_challenge_method", "S256");
  // Always show the account picker: a shared office computer must not connect whoever was last signed in.
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

/**
 * Take the sign-in this person started, once. Returns its PKCE verifier, or null when the state is
 * unknown, someone else's, already used or older than ten minutes.
 */
export async function takeSignIn(
  provider: ProviderKey,
  userId: number,
  nonce: string
) {
  const d = await db();
  const [started] = await d
    .select()
    .from(oauthStates)
    .where(
      and(
        eq(oauthStates.stateHash, hash(nonce)),
        eq(oauthStates.userId, userId),
        eq(oauthStates.provider, provider)
      )
    )
    .limit(1);
  if (!started) return null;
  // One use: a replayed link finds nothing.
  await d.delete(oauthStates).where(eq(oauthStates.id, started.id));
  if (started.createdAt.getTime() < Date.now() - STATE_MINUTES * 60_000)
    return null;
  try {
    return unseal<string>(started.sealedVerifier);
  } catch {
    return null;
  }
}

async function tokenRequest(
  config: ProviderConfig,
  body: Record<string, string>,
  previousRefresh?: string
): Promise<Tokens> {
  const res = await connectFetch(config.tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      ...body,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) {
    // Only OAuth's short error name is read. The rest of the body is never logged or shown: it can
    // echo the code or a token.
    const named = await res
      .json()
      .then(b => (b as { error?: unknown }).error)
      .catch(() => null);
    const reason =
      typeof named === "string" && /^[a-z_]{1,40}$/.test(named) ? named : "";
    console.warn(
      `[connect] ${config.key} token request refused: ${res.status} ${reason || "unnamed"} (${body.grant_type})`
    );
    throw new ConnectError(
      reason === "invalid_client" || reason === "unauthorized_client"
        ? `${config.label} does not recognize this server's client ID and secret. The ${config.label} credentials on the server need correcting.`
        : reason === "invalid_grant"
          ? `${config.label}'s sign-in was not accepted: it expired, was already used, or access was withdrawn. Connect to ${config.label} again.`
          : res.status === 400 || res.status === 401
            ? `${config.label} did not accept the sign-in. Connect to ${config.label} again.`
            : `${config.label} sign-in is not answering (${res.status}).`,
      res.status
    );
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };
  // A refresh may come back without a new refresh token: the one in hand stays good.
  const refreshToken = data.refresh_token ?? previousRefresh;
  if (!data.access_token || !refreshToken)
    throw new ConnectError(
      `${config.label} returned an incomplete sign-in.`,
      502
    );
  return {
    accessToken: data.access_token,
    refreshToken,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
  };
}

export const exchangeCode = (
  config: ProviderConfig,
  code: string,
  verifier: string
) =>
  tokenRequest(config, {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
  });

export async function saveConnection(
  provider: ProviderKey,
  userId: number,
  tokens: Tokens,
  account?: string | null
) {
  const d = await db();
  const sealedTokens = seal(tokens);
  await d
    .insert(oauthConnections)
    .values({ userId, provider, sealedTokens, account: account ?? null })
    .onDuplicateKeyUpdate({
      set: { sealedTokens, ...(account !== undefined ? { account } : {}) },
    });
}

export async function readConnection(provider: ProviderKey, userId: number) {
  const d = await db();
  const [row] = await d
    .select()
    .from(oauthConnections)
    .where(
      and(
        eq(oauthConnections.userId, userId),
        eq(oauthConnections.provider, provider)
      )
    )
    .limit(1);
  if (!row) return null;
  try {
    return { row, tokens: unseal<Tokens>(row.sealedTokens) };
  } catch {
    // Sealed under a key this server no longer has: the person connects again.
    return null;
  }
}

export async function removeConnection(provider: ProviderKey, userId: number) {
  const d = await db();
  await d
    .delete(oauthConnections)
    .where(
      and(
        eq(oauthConnections.userId, userId),
        eq(oauthConnections.provider, provider)
      )
    );
}

/** An access token good for the next few minutes, refreshed and saved when it is close to expiring. */
export async function accessTokenFor(
  config: ProviderConfig,
  userId: number
): Promise<string> {
  const found = await readConnection(config.key, userId);
  if (!found)
    throw new ConnectError(
      `The ${config.label} sign-in this needs is not connected. Connect to ${config.label} again.`,
      401
    );
  if (found.tokens.expiresAt - Date.now() > 5 * 60_000)
    return found.tokens.accessToken;
  try {
    const fresh = await tokenRequest(
      config,
      {
        grant_type: "refresh_token",
        refresh_token: found.tokens.refreshToken,
        scope: config.scopes.join(" "),
      },
      found.tokens.refreshToken
    );
    await saveConnection(config.key, userId, fresh);
    return fresh.accessToken;
  } catch (error) {
    // Another server may have refreshed a moment ago; the old refresh token is then rejected.
    const again = await readConnection(config.key, userId);
    if (again && again.tokens.refreshToken !== found.tokens.refreshToken)
      return again.tokens.accessToken;
    throw error;
  }
}
