import { eq } from "drizzle-orm";
import { procoreConnections } from "../../../drizzle/schema";
import { seal, unseal } from "../../control/crypto";
import { db } from "../../db";
import { ProcoreError, refreshTokens, type ProcoreTokens } from "./client";
import type { ProcoreConfig } from "./config";

export async function saveTokens(
  userId: number,
  tokens: ProcoreTokens,
  procoreLogin?: string | null
) {
  const d = await db();
  const sealedTokens = seal(tokens);
  await d
    .insert(procoreConnections)
    .values({ userId, sealedTokens, procoreLogin: procoreLogin ?? null })
    .onDuplicateKeyUpdate({
      set: {
        sealedTokens,
        ...(procoreLogin !== undefined ? { procoreLogin } : {}),
      },
    });
}

export async function readTokens(userId: number) {
  const d = await db();
  const [row] = await d
    .select()
    .from(procoreConnections)
    .where(eq(procoreConnections.userId, userId))
    .limit(1);
  if (!row) return null;
  try {
    return { row, tokens: unseal<ProcoreTokens>(row.sealedTokens) };
  } catch {
    // Sealed under a key this server no longer has: the person connects again.
    return null;
  }
}

/** An access token that is good for the next few minutes, refreshed and saved when it is close to expiring. */
export async function accessTokenFor(
  config: ProcoreConfig,
  userId: number
): Promise<string> {
  const found = await readTokens(userId);
  if (!found)
    throw new ProcoreError(
      "The Procore sign-in this needs is not connected. Connect to Procore again.",
      401
    );
  if (found.tokens.expiresAt - Date.now() > 5 * 60_000)
    return found.tokens.accessToken;
  try {
    const fresh = await refreshTokens(config, found.tokens.refreshToken);
    await saveTokens(userId, fresh);
    return fresh.accessToken;
  } catch (error) {
    // Another server may have refreshed a moment ago; Procore then rejects the old refresh token.
    const again = await readTokens(userId);
    if (again && again.tokens.refreshToken !== found.tokens.refreshToken)
      return again.tokens.accessToken;
    throw error;
  }
}
