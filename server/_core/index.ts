import { registerConnectCallbacks } from "../services/connect/callback";
import "dotenv/config";
import express from "express";
import compression from "compression";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { PRIVATE_ROBOTS } from "../platform/seo";
import { registerProcoreCallback } from "../services/procore/callback";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { createApiV2Router } from "../api/v2";
import { createMcpRouter } from "../api/mcp";
import { startJobs } from "../jobs";
import { registerDrawingFiles } from "../drawingFiles";
import { registerModelImportFiles } from "../modelImportFiles";
import { registerEmailRoutes } from "../emailRoutes";
import { registerExportRoutes } from "../exportRoutes";
import { prepareLocal, isLocal, isSelfHosted } from "../local";
import {
  runStartupAttach,
  runStartupImport,
  runStartupStairs,
} from "../services/exportImport";
import { sharedHosting, tenantMiddleware } from "../tenancy";
import { validateSharedHostingStartup } from "../tenantStartup";
import {
  controlPlane,
  loadTenantRegistry,
  startRegistryReload,
} from "../tenantRegistry";
import { registerPlatform } from "../platform/routes";
import { signupSettings, sweepSignups } from "../platform/signup";
import { planCatalog } from "../billing/plans";
import { httpAccessError } from "../billing/entitlements";
import { registerStorageProxy } from "./storageProxy";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { backupStatus } from "../services/offsiteBackup";
import { sharedBackupStatus } from "../services/sharedBackup";
import { addRequestStats, controlPool } from "../control/store";
import { startRequestStatsFlush } from "./requestStats";
import { sessionAwareBodyParsers } from "./bodyLimit";
import { platformHealthcheck, registerReadiness } from "./readiness";
import { sdk } from "./sdk";
import { installGracefulShutdown } from "./shutdown";
import { registerContentSecurityPolicy } from "./csp";
import { registerSecurityHeaders } from "./securityHeaders";
import {
  finalErrorHandler,
  forwardAsyncRouteErrors,
  installProcessErrorHandlers,
} from "./errors";
import { controlKeySource } from "../control/crypto";
import { fileStoreConfig } from "../fileStore";
import { flushMonitoring, initMonitoring, reportError } from "./monitoring";
import { requestLog } from "./requestLog";

async function startServer() {
  // Assigned once the HTTP server exists; the closures below read it before then.
  // eslint-disable-next-line prefer-const
  let shutdown: ReturnType<typeof installGracefulShutdown> | undefined;
  // Before any route exists: a rejected async route becomes a 500 for that request, not a dead process.
  forwardAsyncRouteErrors();
  // Error monitoring (SENTRY_DSN). Off without it; see monitoring.ts for exactly what is sent.
  initMonitoring();
  installProcessErrorHandlers({
    // With the server up, requests in progress finish while the report leaves. Before that, wait for it.
    onFatal: reason =>
      shutdown
        ? shutdown.shutdown(reason, 1)
        : void flushMonitoring().finally(() => process.exit(1)),
  });
  // Shared hosting: read the company registry (control database or file) before anything serves.
  await loadTenantRegistry();
  await validateSharedHostingStartup();
  // Where uploaded files live. A half-filled FILES_S3_* stops the boot here, not at the first upload.
  if (sharedHosting())
    console.log(
      JSON.stringify({
        event: "file_storage",
        mode: fileStoreConfig() ? "bucket" : "disk",
      })
    );
  // Where the key that opens company settings comes from. On disk means this server cannot be joined
  // by a second process; REQUIRE_CONFIGURED_SECRETS=true makes that a refusal instead of a note.
  if (controlPlane())
    console.log(
      JSON.stringify({
        event: "control_key",
        source: controlKeySource(),
        ...(controlKeySource() === "file"
          ? {
              note: "set CONTROL_SECRET_KEY before running more than one process",
            }
          : {}),
      })
    );
  // A malformed PLAN_OVERRIDES stops the boot here, not at a customer's first request.
  if (controlPlane()) planCatalog();
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  // Type, referrer, framing and HTTPS-only rules on every response, in every hosting mode.
  registerSecurityHeaders(app);
  // gzip/brotli for JSON, scripts and model text. Crews on cell data were downloading every response uncompressed.
  app.use(compression({ threshold: 1024 }));
  // The host's health checker calls from its own hostname; answer it before company routing turns it away.
  if (sharedHosting() && process.env.CONTROL_DATABASE_URL)
    app.use(
      platformHealthcheck({
        pingDatabase: () => controlPool().query("select 1"),
        backupHealth: () => sharedBackupStatus().health,
        isClosing: () => shutdown?.isClosing() ?? false,
      })
    );
  // Signup and the billing webhook answer on the platform's own hostname, ahead of company routing.
  registerPlatform(app);
  app.use(tenantMiddleware);
  // A company's workspace is private: search engines are told to stay out of all of it.
  app.get("/robots.txt", (_req, res) => {
    res
      .set("Cache-Control", "public, max-age=3600")
      .type("text/plain")
      .send(PRIVATE_ROBOTS);
  });
  // One structured line per API request, and a request ID on every API response.
  app.use(requestLog());
  // Uploads, file downloads and the REST API follow the same plan rules as the app's own calls
  // (which are checked per procedure). Sign-in and public configuration always answer.
  if (sharedHosting())
    app.use("/api", (req, res, next) => {
      if (
        /^\/(trpc|auth|oidc|oauth|platform|health|mcp|email)(\/|$)/.test(
          req.path
        )
      )
        return next();
      const denied = httpAccessError({ method: req.method });
      if (denied) return void res.status(denied.status).json(denied);
      next();
    });
  // Body parsing: 50 MB for signed-in sessions (uploads travel as JSON), 1 MB for everyone else.
  app.use(sessionAwareBodyParsers(token => sdk.verifySession(token)));
  await prepareLocal(app);
  // Page Content-Security-Policy, enforced; CSP_REPORT_ONLY=true reports without blocking (see csp.ts).
  if (isSelfHosted() && process.env.NODE_ENV !== "development")
    registerContentSecurityPolicy(app);
  // Shared hosting: the same policy, reporting only until a clean report-only period on live
  // (the path self-hosted took). CSP_ENFORCE=true then blocks, with no code change.
  else if (sharedHosting() && process.env.NODE_ENV !== "development")
    registerContentSecurityPolicy(app, {
      reportOnly: process.env.CSP_ENFORCE !== "true",
    });
  // One-time data import for self-hosted deployments (IMPORT_EXPORT_KEY); finishes before serving requests.
  if (isSelfHosted()) {
    await runStartupImport();
    await runStartupAttach();
    await runStartupStairs();
  }
  if (sharedHosting()) registerStorageProxy(app);
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  // Shared hosting has one database per company, so readiness there is checked per company by the operator tools.
  if (!sharedHosting())
    registerReadiness(app, {
      pingDatabase: async () => (await db()).execute(sql`select 1`),
      backupHealth: () => backupStatus().health,
      isClosing: () => shutdown?.isClosing() ?? false,
    });
  // With a control database, readiness means the registry answers; the backup word is the worst case across companies.
  else if (process.env.CONTROL_DATABASE_URL)
    registerReadiness(app, {
      pingDatabase: () => controlPool().query("select 1"),
      backupHealth: () => sharedBackupStatus().health,
      isClosing: () => shutdown?.isClosing() ?? false,
    });
  // While shutting down, ask clients to drop keep-alive so their next request reaches the new instance.
  app.use((_req, res, next) => {
    if (shutdown?.isClosing()) res.set("Connection", "close");
    next();
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  if (!isLocal()) registerOAuthRoutes(app);
  // Procore sign-in return on a single-company server; a shared server answers on the service's own address.
  if (!sharedHosting()) {
    registerProcoreCallback(app);
    registerConnectCallbacks(app);
  }
  // Drawing files (PDF / page image) streamed same-origin for the sheet viewer
  registerDrawingFiles(app);
  registerModelImportFiles(app);
  registerExportRoutes(app);
  registerEmailRoutes(app);
  // REST API v2 (bearer tokens)
  app.use(
    "/api/v2",
    (req, res, next) => {
      // Same plan rules as the app: the API is its own module, and a lapsed company is read-only.
      const denied = httpAccessError({
        method: req.method,
        module: "integrations",
      });
      if (denied) return void res.status(denied.status).json(denied);
      next();
    },
    createApiV2Router()
  );
  // MCP endpoint (bearer tokens, read-only lookups) for AI assistants such as Highlight or Claude.
  app.use(
    "/api/mcp",
    (_req, res, next) => {
      // Every MCP call travels as a POST but only reads, so a lapsed (read-only) company keeps it.
      const denied = httpAccessError({ method: "GET", module: "integrations" });
      if (denied) return void res.status(denied.status).json(denied);
      next();
    },
    createMcpRouter()
  );
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError({ error, path, ctx, req }) {
        // Only faults: a refused, missing or invalid request is the caller's, not an incident.
        if (error.code === "INTERNAL_SERVER_ERROR") {
          const requestId = req.res?.getHeader("X-Request-Id");
          reportError(error.cause ?? error, {
            kind: "procedure",
            route: path,
            requestId: typeof requestId === "string" ? requestId : undefined,
            userId: ctx?.user?.id,
          });
        }
        const cause = error.cause as
          | { code?: unknown; cause?: { code?: unknown } }
          | undefined;
        const value = cause?.cause?.code ?? cause?.code;
        const databaseCode =
          typeof value === "string" && /^[A-Z0-9_]{1,64}$/.test(value)
            ? value
            : undefined;
        console.warn(
          JSON.stringify({
            event: "request_failed",
            path,
            code: error.code,
            databaseCode,
          })
        );
      },
    })
  );
  // An unknown API path is an error, not the app's HTML page with a 200.
  app.use(
    "/api",
    (_req, res) => void res.status(404).json({ error: "Not found" })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  // Last: anything a route or parser passed to next(error).
  app.use(finalErrorHandler());

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(
    port,
    isLocal() && !isSelfHosted() ? "127.0.0.1" : "0.0.0.0",
    () => {
      console.log(`Server listening on port ${port}`);
      startJobs();
      // Pick up new companies and billing changes without a restart; close out unfinished signups.
      startRegistryReload(async () => {
        const signup = signupSettings();
        if (signup.ok) await sweepSignups(signup.settings);
      });
    }
  );
  shutdown = installGracefulShutdown(server);
  // Request counts go to the control database once a minute, and once more as the process stops.
  if (sharedHosting() && process.env.CONTROL_DATABASE_URL) {
    const stats = startRequestStatsFlush(rows => addRequestStats(rows));
    for (const signal of ["SIGTERM", "SIGINT"] as const)
      process.once(signal, () => void stats.flush());
  }
}

startServer().catch(error => {
  console.error(error);
  process.exit(1);
});
