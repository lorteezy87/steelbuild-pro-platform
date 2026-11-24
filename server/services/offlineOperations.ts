import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { offlineOperationReceipts } from "../../drizzle/schema";
import type { ReportTx } from "./dailyPosting";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)])
    );
  return value;
}
export function operationPayloadHash(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(payload)))
    .digest("hex");
}

/** The receipt and business mutation share one transaction. Duplicate inserts wait
 * for the first transaction; failed transactions leave no committed reservation.
 * Callers MUST authorize the current user/project before invoking, even on replay.
 */
export async function withOperationReceipt<T>(
  tx: ReportTx,
  input: {
    userId: number;
    operationId?: string;
    kind: string;
    payload: unknown;
  },
  apply: () => Promise<T>
): Promise<{ response: T; replayed: boolean }> {
  if (!input.operationId) return { response: await apply(), replayed: false };
  const hash = operationPayloadHash(input.payload);
  await tx
    .insert(offlineOperationReceipts)
    .values({
      userId: input.userId,
      operationId: input.operationId,
      kind: input.kind,
      payloadHash: hash,
    })
    .onDuplicateKeyUpdate({ set: { operationId: input.operationId } });
  const [receipt] = await tx
    .select()
    .from(offlineOperationReceipts)
    .where(
      and(
        eq(offlineOperationReceipts.userId, input.userId),
        eq(offlineOperationReceipts.operationId, input.operationId)
      )
    )
    .for("update");
  if (!receipt || receipt.kind !== input.kind || receipt.payloadHash !== hash)
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "Operation ID was already used with different content. Keep the original payload or resolve the conflict with a new operation.",
    });
  if (receipt.response !== null)
    return { response: receipt.response as T, replayed: true };
  const response = await apply();
  await tx
    .update(offlineOperationReceipts)
    .set({ response })
    .where(eq(offlineOperationReceipts.id, receipt.id));
  return { response, replayed: false };
}

export function assertReportRevision(actual: number, expected?: number) {
  if (expected !== undefined && expected !== actual)
    throw new TRPCError({
      code: "CONFLICT",
      message: `This report changed on the server (revision ${actual}). Review the current report before applying your offline changes.`,
    });
}
