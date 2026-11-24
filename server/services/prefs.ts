import { eq, inArray } from "drizzle-orm";
import { userPrefs } from "../../drizzle/schema";
import { getSetting } from "../bootstrap";
import { db } from "../db";
import {
  resolvePrefs,
  sanitizeOverrides,
  type Prefs,
  type PrefsPatch,
} from "@shared/prefs";

/** Settings key holding the company defaults (a sparse PrefsPatch). */
export const PREF_DEFAULTS_KEY = "pref_defaults";

export async function loadCompanyDefaults(): Promise<PrefsPatch> {
  return sanitizeOverrides(await getSetting<unknown>(PREF_DEFAULTS_KEY, {}));
}

export async function loadPrefsRow(userId: number) {
  const d = await db();
  const rows = await d
    .select()
    .from(userPrefs)
    .where(eq(userPrefs.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

/** Effective settings for many users at once (notification filtering, digests, schedules). */
export async function loadPrefsFor(
  userIds: number[]
): Promise<Map<number, Prefs>> {
  const ids = Array.from(
    new Set(userIds.filter(n => Number.isInteger(n) && n > 0))
  );
  const out = new Map<number, Prefs>();
  if (!ids.length) return out;
  const company = await loadCompanyDefaults();
  const d = await db();
  const rows = await d
    .select()
    .from(userPrefs)
    .where(inArray(userPrefs.userId, ids));
  const byId = new Map(rows.map(r => [r.userId, r.prefs]));
  for (const id of ids) out.set(id, resolvePrefs(company, byId.get(id) ?? {}));
  return out;
}
