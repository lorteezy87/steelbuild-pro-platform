import { and, eq } from "drizzle-orm";
import { tasks } from "../../drizzle/schema";
import type { Db } from "../db";

const sourceQuantities = [
  "plannedTons",
  "erectedTons",
  "plannedPieces",
  "erectedPieces",
  "budgetCost",
] as const;
type QuantityRow = Pick<
  typeof tasks.$inferSelect,
  "id" | (typeof sourceQuantities)[number]
>;

/** Leaf quantities belong to posting/edit transactions, never to a stale forecast snapshot. */
export function projectionPatch<T extends Record<string, unknown>>(
  next: T,
  summary: boolean
): Partial<T> {
  const patch = { ...next };
  if (!summary) for (const key of sourceQuantities) delete patch[key];
  return patch;
}

export async function persistTaskProjection(
  d: Db,
  before: QuantityRow,
  next: Record<string, unknown>,
  summary: boolean
) {
  const patch = projectionPatch(next, summary);
  const changed = Object.entries(patch).some(([key, value]) => {
    const old = (before as unknown as Record<string, unknown>)[key];
    return typeof value === "number" && typeof old === "number"
      ? Math.abs(value - old) > 1e-6
      : (old ?? null) !== (value ?? null);
  });
  if (!changed) return;
  // Abort a stale projection instead of acknowledging its recovery marker. Quantities are NOT SET on leaves.
  const result = await d
    .update(tasks)
    .set(patch)
    .where(
      and(
        eq(tasks.id, before.id),
        ...sourceQuantities.map(key => eq(tasks[key], before[key]))
      )
    );
  const affected = (result as unknown as [{ affectedRows: number }])[0]
    .affectedRows;
  if (affected !== 1)
    throw new Error(
      "Task quantities changed during forecast; retry recomputation"
    );
}

/** A changed source after an earlier task write also leaves the recovery event pending. */
export function assertProjectionSourcesUnchanged(
  before: QuantityRow[],
  current: QuantityRow[]
) {
  const byId = new Map(current.map(row => [row.id, row]));
  for (const row of before) {
    const now = byId.get(row.id);
    if (!now || sourceQuantities.some(key => now[key] !== row[key]))
      throw new Error(
        "Task quantities changed during forecast; retry recomputation"
      );
  }
}
