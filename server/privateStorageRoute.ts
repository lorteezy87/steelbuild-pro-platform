import { httpAccessError, seatHoldError } from "./billing/entitlements";
import type { Request, Response } from "express";
import { authFailureStatus } from "./_core/authFailure";
import { and, eq, or } from "drizzle-orm";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  documents,
  documentVersions,
  drawingRevisions,
  drawingSheets,
  expenses,
} from "../drizzle/schema";
import { sdk } from "./_core/sdk";
import { db } from "./db";
import { hasPriv, requireJobModule, requirePriv } from "./security/guard";
import { privateStoragePath, privateStorageResponse } from "./privateStorage";

/** This route never accepts bearer URLs or query-string signatures. */
export async function servePrivateStorage(req: Request, res: Response) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  let user;
  try {
    user = await sdk.authenticateRequest(req);
  } catch (error) {
    return void res.sendStatus(authFailureStatus(error));
  }
  if (!user.isActive || user.accessType === "passive")
    return void res.sendStatus(403);
  // Same plan rules as /api: a suspended company's files stay closed, and a person whose seat is
  // beyond the paid seats (after a downgrade) waits like they do in the app.
  if (httpAccessError({ method: "GET" }) || (await seatHoldError(user)))
    return void res.sendStatus(403);
  try {
    const key = (req.params as Record<string, string>)["0"];
    privateStoragePath(key);
    const d = await db(),
      ctx = { user, req };
    let projectId: number | undefined;
    if (key.startsWith("documents/")) {
      const [row] = await d
        .select({ projectId: documents.projectId })
        .from(documentVersions)
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .where(
          and(eq(documentVersions.fileKey, key), eq(documents.isDeleted, false))
        )
        .limit(1);
      if (!row) return void res.sendStatus(404);
      projectId = row.projectId;
    } else if (key.startsWith("drawings/")) {
      const [row] = await d
        .select({ projectId: drawingSheets.projectId })
        .from(drawingRevisions)
        .innerJoin(
          drawingSheets,
          eq(drawingSheets.id, drawingRevisions.sheetId)
        )
        .where(
          or(
            eq(drawingRevisions.fileKey, key),
            eq(drawingRevisions.previewKey, key)
          )
        )
        .limit(1);
      if (!row) return void res.sendStatus(404);
      projectId = row.projectId;
    } else if (key.startsWith("receipts/")) {
      const url = `/manus-storage/${key.split("/").map(encodeURIComponent).join("/")}`;
      const [row] = await d
        .select()
        .from(expenses)
        .where(eq(expenses.receiptUrl, url))
        .limit(1);
      if (!row) return void res.sendStatus(404);
      projectId = row.projectId;
      // Whoever decides on an expense has to be able to read its receipt.
      if (
        row.userId !== user.id &&
        !(await hasPriv(ctx, "expense.approve", projectId))
      )
        await requirePriv(ctx, "project.financials", projectId);
    } else if (/^company\/logo_[\w.-]+\.(png|jpe?g|webp)$/i.test(key)) {
      // Active tenant members may view company branding, including a newly uploaded draft.
    } else {
      // Imported models must use the model route's soft-delete and DB checks.
      return void res.sendStatus(404);
    }
    if (projectId !== undefined) await requireJobModule(ctx, projectId);
    const file = await privateStorageResponse(key);
    res.set("Content-Length", file.headers.get("content-length")!);
    // Only raster images render inline; arbitrary uploads cannot run active content.
    const ext = key.split(".").pop()?.toLowerCase();
    const mime = (
      {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
      } as Record<string, string>
    )[ext || ""];
    res.set("Content-Type", mime || "application/octet-stream");
    if (!mime) res.set("Content-Disposition", "attachment");
    await pipeline(
      Readable.fromWeb(file.body as import("node:stream/web").ReadableStream),
      res
    );
  } catch {
    if (res.headersSent) res.destroy();
    else res.sendStatus(404);
  }
}
