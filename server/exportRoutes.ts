import type { Express, Request, Response } from "express";
import { authFailureStatus, UNAVAILABLE_TEXT } from "./_core/authFailure";
import { sdk } from "./_core/sdk";
import { requireAdmin } from "./security/guard";
import { buildDataExportZip, ExportSizeError } from "./services/dataExport";
import { orgToday } from "./services/calendars";
import { logActivity } from "./services/events";

// A process-local resource guard, not a permissions or data-integrity mechanism.
let exporting = false;
export function registerExportRoutes(app: Express): void {
  app.get("/api/admin/export.zip", async (req: Request, res: Response) => {
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    let user;
    try {
      user = await sdk.authenticateRequest(req);
    } catch (error) {
      const status = authFailureStatus(error);
      return void res
        .status(status)
        .send(status === 401 ? "Sign in to export data." : UNAVAILABLE_TEXT);
    }
    if (!user.isActive || user.accessType === "passive")
      return void res.status(403).send("Your account does not have access.");
    const ctx = { user, req };
    try {
      requireAdmin(ctx);
    } catch {
      return void res.status(403).send("Administrator access is required.");
    }
    if (exporting) {
      res.set("Retry-After", "30");
      return void res
        .status(429)
        .send("Another export is being prepared. Try again shortly.");
    }
    exporting = true;
    try {
      const result = await buildDataExportZip({
        id: user.id,
        name: user.name,
        email: user.email,
      });
      if (res.destroyed) return;
      const day = await orgToday();
      await logActivity(ctx, {
        projectId: null,
        entityType: "dataExport",
        entityId: user.id,
        action: "export",
        summary: `downloaded administrative CSV backup (${Object.values(result.rowCounts).reduce((sum, count) => sum + count, 0)} rows; ${result.zip.length} bytes)`,
      });
      res.set({
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="steelbuild-pro-export-${day}.zip"`,
        "Content-Length": String(result.zip.length),
      });
      res.send(Buffer.from(result.zip));
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ExportSizeError) res.status(413).send(error.message);
      else {
        console.error(
          "[admin export] failed:",
          error instanceof Error ? error.message : error
        );
        res
          .status(500)
          .send(
            "Could not prepare the export. Please try again or contact your administrator."
          );
      }
    } finally {
      exporting = false;
    }
  });
}
