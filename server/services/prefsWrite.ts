import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { userPrefs } from "../../drizzle/schema";
import { loadPrefsRow } from "./prefs";
import { db } from "../db";
import { sanitizeOverrides, type PrefsPatch } from "@shared/prefs";

export const isDuplicate = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "ER_DUP_ENTRY" || err?.cause?.code === "ER_DUP_ENTRY";
};

/**
 * Write new sparse overrides with optimistic concurrency. Patches merge leaf by
 * leaf, so on a concurrent write we re-read and re-apply instead of failing.
 */
export async function writeOverrides(
  userId: number,
  change: (current: PrefsPatch) => PrefsPatch
) {
  const d = await db();
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await loadPrefsRow(userId);
    const next = change(sanitizeOverrides(row?.prefs ?? {}));
    if (!row) {
      try {
        await d.insert(userPrefs).values({
          userId,
          prefs: next as Record<string, unknown>,
          version: 1,
        });
        return;
      } catch (e) {
        if (isDuplicate(e)) continue; // created concurrently: retry as an update
        throw e;
      }
    }
    const [res] = await d
      .update(userPrefs)
      .set({ prefs: next as Record<string, unknown>, version: row.version + 1 })
      .where(
        and(eq(userPrefs.userId, userId), eq(userPrefs.version, row.version))
      );
    if (res.affectedRows === 1) return;
  }
  throw new TRPCError({
    code: "CONFLICT",
    message: "Settings were changed in another window. Reload and try again.",
  });
}
