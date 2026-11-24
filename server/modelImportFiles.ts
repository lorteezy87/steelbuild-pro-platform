import { sharedHosting } from "./tenancy";
import { authFailureStatus, UNAVAILABLE_TEXT } from "./_core/authFailure";
import { privateStorageResponse } from "./privateStorage";
/**
 * POST /api/model-imports/upload?projectId&name&fileName accepts raw bytes with Content-Length.
 * GET /api/model-imports/:id/file is the only file URL exposed by the import API.
 * storagePut is buffer-only in BOTH hosted and LOCAL_MODE: two process-wide upload slots bound memory.
 */
import type { Express, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { and, eq } from "drizzle-orm";
import { modelImports, type User } from "../drizzle/schema";
import {
  defaultImportTransform,
  formatFromFileName,
  importNameSchema,
} from "@shared/modelImport";
import { sdk } from "./_core/sdk";
import { db } from "./db";
import { requireJobModule } from "./security/guard";
import { storageGetSignedUrl, storagePut } from "./storage";
import {
  drawingContentDisposition,
  drawingEtagMatches,
} from "./drawingFileResponse";
import { logActivity } from "./services/events";
import { importRow, lockImportProject } from "./services/modelImports";
import {
  acquireImportUpload,
  ImportFileError,
  importContentLength,
  importContentType,
  readImportUpload,
  safeImportFileName,
} from "./services/modelImportUpload";

export const importFileUrl = (id: number) => `/api/model-imports/${id}/file`;
async function authenticate(req: Request): Promise<User> {
  let user: User;
  try {
    user = await sdk.authenticateRequest(req);
  } catch (error) {
    const status = authFailureStatus(error);
    throw new ImportFileError(
      status,
      status === 401 ? "Sign in to access imported models" : UNAVAILABLE_TEXT
    );
  }
  if (!user.isActive || user.accessType === "passive")
    throw new ImportFileError(403, "Your account does not have access");
  return user;
}
function sendError(res: Response, error: unknown) {
  if (res.destroyed) return;
  const status = error instanceof ImportFileError ? error.status : 502;
  if (status === 502)
    console.error(
      "[model-imports] file failed:",
      error instanceof Error ? error.message : error
    );
  if (res.headersSent) {
    res.destroy(error instanceof Error ? error : undefined);
    return;
  }
  for (const header of [
    "Content-Length",
    "Content-Disposition",
    "Content-Type",
    "ETag",
  ])
    res.removeHeader(header);
  res
    .status(status)
    .json({
      error:
        error instanceof ImportFileError
          ? error.message
          : "Model storage is unavailable. Please try again.",
    });
}
export function registerModelImportFiles(app: Express) {
  app.post("/api/model-imports/upload", async (req: Request, res: Response) => {
    res.set("X-Content-Type-Options", "nosniff");
    let release: (() => void) | undefined;
    try {
      const user = await authenticate(req),
        ctx = { user, req };
      const project = req.query.projectId;
      if (
        typeof project !== "string" ||
        !/^[1-9]\d*$/.test(project) ||
        !Number.isSafeInteger(Number(project))
      )
        throw new ImportFileError(400, "A valid projectId is required");
      const projectId = Number(project);
      const name = importNameSchema.safeParse(req.query.name);
      if (!name.success)
        throw new ImportFileError(
          400,
          "Provide a model name between 1 and 160 characters"
        );
      const fileName = req.query.fileName;
      if (
        typeof fileName !== "string" ||
        !fileName.trim() ||
        fileName.length > 1024
      )
        throw new ImportFileError(400, "A valid fileName is required");
      const format = formatFromFileName(fileName);
      if (!format)
        throw new ImportFileError(
          415,
          "Only .ifc and .glb model files are supported"
        );
      const length = importContentLength(req.get("Content-Length"));
      if (req.get("Transfer-Encoding"))
        throw new ImportFileError(
          400,
          "Send a raw file with Content-Length, not a chunked upload"
        );
      try {
        await requireJobModule(ctx, projectId, "project.edit");
      } catch {
        throw new ImportFileError(
          403,
          "Model upload requires project.edit access on this job"
        );
      }
      const d = await db();
      // Verify the job exists before reading the body; repeat under lock before inserting.
      await d
        .transaction(tx => lockImportProject(tx, projectId))
        .catch(error => {
          if (error?.code === "NOT_FOUND")
            throw new ImportFileError(404, "Job not found");
          throw error;
        });
      release = acquireImportUpload(length);
      const { bytes, sha256, detected } = await readImportUpload(
        req,
        length,
        format
      );
      if (res.destroyed || req.aborted) return;
      const stored = await storagePut(
        `projects/${projectId}/model-imports/${randomUUID()}.${format}`,
        bytes,
        importContentType(format)
      );
      const result = await d.transaction(async tx => {
        await lockImportProject(tx, projectId);
        const [{ id }] = await tx
          .insert(modelImports)
          .values({
            projectId,
            name: name.data,
            format,
            fileName: safeImportFileName(fileName),
            fileKey: stored.key,
            sizeBytes: length,
            sha256,
            status: format === "ifc" ? "processing" : "ready",
            elementCount: 0,
            meta:
              detected.format === "ifc" ? { schema: detected.schema } : null,
            transform: defaultImportTransform(),
            visible: true,
            version: 1,
            createdBy: user.id,
            updatedBy: user.id,
          })
          .$returningId();
        const [row] = await tx
          .select()
          .from(modelImports)
          .where(eq(modelImports.id, id))
          .limit(1);
        return importRow(row, user.name);
      });
      await logActivity(ctx, {
        projectId,
        entityType: "modelImport",
        entityId: result.id,
        action: "upload",
        summary: `Uploaded ${format.toUpperCase()} model ${result.name}`,
      });
      res.status(201).json({ import: result });
    } catch (error) {
      // Stop reading immediately; close after the error response so over-limit clients still get 413.
      req.pause();
      if (!req.complete && !res.headersSent) {
        res.set("Connection", "close");
        res.once("finish", () => req.destroy());
      }
      sendError(res, error);
    } finally {
      release?.();
    }
  });
  app.get(
    "/api/model-imports/:id/file",
    async (req: Request, res: Response) => {
      res.set("X-Content-Type-Options", "nosniff");
      const controller = new AbortController();
      const onClose = () => {
        if (!res.writableFinished) controller.abort();
      };
      res.once("close", onClose);
      try {
        const user = await authenticate(req);
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id <= 0)
          throw new ImportFileError(404, "Not found");
        const d = await db();
        const [row] = await d
          .select()
          .from(modelImports)
          .where(
            and(eq(modelImports.id, id), eq(modelImports.isDeleted, false))
          )
          .limit(1);
        if (!row) throw new ImportFileError(404, "Not found");
        try {
          await requireJobModule({ user, req }, row.projectId);
        } catch {
          throw new ImportFileError(404, "Not found");
        }
        const etag = `"${row.sha256}"`;
        res.set({ "Cache-Control": "private, no-cache", ETag: etag });
        if (drawingEtagMatches(req.get("If-None-Match"), etag))
          return void res.status(304).end();
        controller.signal.throwIfAborted();
        const up = sharedHosting()
          ? await privateStorageResponse(row.fileKey)
          : await fetch(await storageGetSignedUrl(row.fileKey), {
              signal: controller.signal,
            });
        if (!up.ok || !up.body)
          throw new ImportFileError(
            502,
            "Model storage is unavailable. Please try again."
          );
        res.set({
          "Content-Type": importContentType(row.format),
          "Content-Disposition": drawingContentDisposition(
            safeImportFileName(row.fileName),
            "attachment"
          ),
        });
        const contentLength = up.headers.get("content-length");
        if (contentLength) res.set("Content-Length", contentLength);
        await pipeline(
          Readable.fromWeb(up.body as import("node:stream/web").ReadableStream),
          res,
          { signal: controller.signal }
        );
      } catch (error) {
        const disconnected = controller.signal.aborted || res.destroyed;
        controller.abort();
        if (!disconnected) sendError(res, error);
      } finally {
        res.off("close", onClose);
      }
    }
  );
}
