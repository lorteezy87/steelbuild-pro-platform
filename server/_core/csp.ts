import { monitoringSettings } from "./monitoring";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import express, { type Express } from "express";

/** sha256 sources for the inline scripts in the built page, so the policy can allow exactly those. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(
    /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi
  )) {
    if (match[1].trim())
      hashes.push(
        `'sha256-${createHash("sha256").update(match[1]).digest("base64")}'`
      );
  }
  return hashes;
}

/**
 * The page policy. Notes on the loosened parts:
 * - 'wasm-unsafe-eval': the IFC model reader is WebAssembly.
 * - blob: workers/scripts: the PDF and model viewers start workers from blob URLs.
 * - style 'unsafe-inline': components set style attributes; that cannot be hashed.
 * No outside host is allowed (fonts ship with the app), with one exception: when error monitoring is
 * configured, the page may post error reports to that one ingest host.
 */
export function fullPolicy(
  scriptHashes: string[],
  reportPath: string,
  /** Extra origins the page may post to. Only the error-monitoring ingest host, when monitoring is on. */
  connectOrigins: string[] = []
) {
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' blob: ${scriptHashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    ["connect-src 'self' data: blob:", ...connectOrigins].join(" "),
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    `report-uri ${reportPath}`,
  ].join("; ");
}

export const CSP_REPORT_PATH = "/api/csp-report";
const MAX_DISTINCT = 200;

type Options = {
  indexHtml?: string;
  log?: (line: string) => void;
  reportOnly?: boolean;
};

/**
 * Content-Security-Policy for the app's pages. Enforced: a script or connection the policy does not allow is
 * blocked by the browser, which is what limits the damage of an injected script. Each distinct violation is also
 * logged once ("csp_violation") so a blocked feature shows up in the server log.
 *
 * It ran as Report-Only on live first (2026-11-14 to 11-16, no violations) and was then rehearsed enforced on a
 * restored copy of live data, including the IFC model viewer and the drawing PDF viewer.
 * CSP_REPORT_ONLY=true switches back to reporting without blocking, with no code change, if a screen misbehaves.
 */
export function registerContentSecurityPolicy(
  app: Express,
  options: Options = {}
) {
  const reportOnly =
    options.reportOnly ?? process.env.CSP_REPORT_ONLY === "true";
  const header = reportOnly
    ? "Content-Security-Policy-Report-Only"
    : "Content-Security-Policy";
  const log = options.log ?? (line => console.warn(line));
  let html = options.indexHtml;
  if (html === undefined) {
    try {
      html = readFileSync(
        path.resolve(import.meta.dirname, "public", "index.html"),
        "utf8"
      );
    } catch {
      html = "";
    }
  }
  const monitoring = monitoringSettings();
  const policy = fullPolicy(
    inlineScriptHashes(html),
    CSP_REPORT_PATH,
    monitoring ? [monitoring.ingestOrigin] : []
  );
  const seen = new Set<string>();

  // Reports arrive unauthenticated by design (the browser sends them), so: tiny body, bounded memory, no echo.
  app.post(
    CSP_REPORT_PATH,
    express.text({ type: () => true, limit: "8kb" }),
    (req, res) => {
      res.status(204).end();
      try {
        const parsed = JSON.parse(
          typeof req.body === "string" ? req.body : "{}"
        );
        const report =
          parsed?.["csp-report"] ??
          (Array.isArray(parsed) ? parsed[0]?.body : parsed?.body) ??
          {};
        const clip = (value: unknown, max: number) =>
          typeof value === "string" ? value.slice(0, max) : undefined;
        const directive = clip(
          report["effective-directive"] ??
            report.effectiveDirective ??
            report["violated-directive"],
          60
        );
        const rawBlocked = clip(
          report["blocked-uri"] ?? report.blockedURL,
          300
        );
        if (!directive || !rawBlocked) return;
        // Keep the origin (or keyword such as "inline" / "eval"), never a full URL with a path or query.
        let blocked = rawBlocked;
        try {
          blocked = new URL(rawBlocked).origin;
        } catch {
          /* keyword */
        }
        let page: string | undefined;
        try {
          page = new URL(
            clip(report["document-uri"] ?? report.documentURL, 500) ?? ""
          ).pathname
            .replace(/\d+/g, ":n")
            .slice(0, 80);
        } catch {
          page = undefined;
        }
        const key = `${directive}|${blocked}`;
        if (seen.has(key) || seen.size >= MAX_DISTINCT) return;
        seen.add(key);
        log(
          JSON.stringify({ event: "csp_violation", directive, blocked, page })
        );
      } catch {
        /* not a report */
      }
    }
  );

  app.use((req, res, next) => {
    // Pages only. API answers are JSON, stored files carry their own stricter sandbox policy.
    if (
      req.method === "GET" &&
      !req.path.startsWith("/api/") &&
      !req.path.startsWith("/assets/") &&
      !req.path.startsWith("/manus-storage/")
    ) {
      res.set(header, policy);
    }
    next();
  });
  return { policy, header };
}
