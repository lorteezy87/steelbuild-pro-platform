/** Read-only inventory. Does not load .env, write files, copy data or download URLs. */
import { loadTenantRegistry } from "../server/tenantRegistry";
import mysql from "mysql2/promise";
import path from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { configuredTenants } from "../server/tenancy";
export function inventoryKey(
  key: unknown,
  url: unknown
): { key: string | null; external: boolean; error?: string } {
  const external =
    typeof url === "string" && !!url && !url.startsWith("/manus-storage/");
  let candidate =
    typeof key === "string" && key
      ? key
      : typeof url === "string" && url.startsWith("/manus-storage/")
        ? url.slice(15)
        : null;
  if (!candidate)
    return {
      key: null,
      external,
      error: "No private storage key; recover and map bytes manually",
    };
  try {
    if (!(typeof key === "string" && key))
      candidate = decodeURIComponent(candidate);
  } catch {
    return { key: null, external, error: "Invalid URL encoding" };
  }
  if (
    candidate.includes("\\") ||
    /[:%\x00-\x1f]/.test(candidate) ||
    path.isAbsolute(candidate) ||
    candidate
      .split("/")
      .some(p => !p || p === "." || p === ".." || /[. ]$/.test(p))
  )
    return { key: null, external, error: "Unsafe storage key" };
  return { key: candidate, external };
}
async function inspectFile(root: string, key: string) {
  if ((await lstat(root)).isSymbolicLink())
    throw new Error("Symlink or junction source root");
  const base = await realpath(root);
  let cursor = root;
  for (const part of key.split("/")) {
    cursor = path.join(cursor, part);
    if ((await lstat(cursor)).isSymbolicLink())
      throw new Error("Symlink or junction in source path");
  }
  const resolved = await realpath(cursor);
  if (!resolved.startsWith(base + path.sep))
    throw new Error("Source escapes root");
  const info = await lstat(resolved);
  if (!info.isFile()) throw new Error("Not a regular file");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(resolved)) hash.update(chunk);
  return { bytes: info.size, sha256: hash.digest("hex") };
}
export async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const sourceRoot = option("--source-root");
  const tenantId = option("--tenant");
  if (tenantId) await loadTenantRegistry();
  const tenant = tenantId
    ? configuredTenants().find(t => t.id === tenantId)
    : undefined;
  if (tenantId && !tenant)
    throw new Error(
      "Requested registry tenant is not configured; set SHARED_HOSTING=true and TENANTS_CONFIG_FILE"
    );
  const targetRoot = tenant?.storageRoot || option("--target-root");
  if (!process.env.DATABASE_URL)
    throw new Error(
      "Set explicit source DATABASE_URL using a read-only account; .env is not loaded"
    );
  if (
    !targetRoot ||
    !path.isAbsolute(targetRoot) ||
    (sourceRoot && !path.isAbsolute(sourceRoot))
  )
    throw new Error(
      "Provide absolute --target-root (or --tenant) and optional absolute --source-root"
    );
  // The explicit DATABASE_URL always refers to the source, never the registry target DB.
  const connection = await mysql.createConnection(process.env.DATABASE_URL);
  const rows: Array<{
    source: string;
    id: number | string;
    key?: unknown;
    url?: unknown;
  }> = [];
  try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query(
      "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
    );
    const queries = [
      [
        "document_versions",
        "SELECT id,fileKey AS `key`,url FROM document_versions",
      ],
      [
        "drawing_revisions.pdf",
        "SELECT id,fileKey AS `key`,url FROM drawing_revisions WHERE fileKey IS NOT NULL OR url IS NOT NULL",
      ],
      [
        "drawing_revisions.preview",
        "SELECT id,previewKey AS `key`,previewUrl AS url FROM drawing_revisions WHERE previewKey IS NOT NULL OR previewUrl IS NOT NULL",
      ],
      ["model_imports", "SELECT id,fileKey AS `key` FROM model_imports"],
      [
        "expenses",
        "SELECT id,receiptUrl AS url FROM expenses WHERE receiptUrl IS NOT NULL",
      ],
    ];
    for (const [source, query] of queries) {
      const [results] = await connection.query<any[]>(query);
      rows.push(...results.map(row => ({ source, ...row })));
    }
    const [settings] = await connection.query<any[]>(
      "SELECT `value` FROM settings WHERE `key`='company_profile'"
    );
    for (const setting of settings) {
      const profile =
        typeof setting.value === "string"
          ? JSON.parse(setting.value)
          : setting.value;
      if (profile?.logoUrl)
        rows.push({
          source: "company_profile.logoUrl",
          id: "company_profile",
          url: profile.logoUrl,
        });
    }
    await connection.rollback();
  } finally {
    await connection.end();
  }
  const inventory = [];
  for (const row of rows) {
    const entry = inventoryKey(row.key, row.url);
    if (entry.key) {
      const pattern =
        row.source === "document_versions"
          ? /^documents\//
          : row.source.startsWith("drawing_revisions")
            ? /^drawings\//
            : row.source === "expenses"
              ? /^receipts\//
              : row.source === "company_profile.logoUrl"
                ? /^company\/logo_[A-Za-z0-9_.-]+\.(png|jpe?g|webp)$/i
                : /^projects\/[1-9]\d*\/model-imports\//;
      if (!pattern.test(entry.key))
        entry.error =
          "Key is outside supported private download namespace; review and remap";
    }
    let sourceCheck: unknown = null;
    if (entry.key && sourceRoot) {
      try {
        sourceCheck = await inspectFile(sourceRoot, entry.key);
      } catch {
        sourceCheck = { error: "Missing, unsafe or unreadable source file" };
      }
    }
    inventory.push({
      source: row.source,
      id: row.id,
      ...entry,
      sourceCheck,
      targetRelativePath: entry.key,
      action: entry.error
        ? "BLOCK: manually recover/map file"
        : !sourceRoot
          ? "BLOCK: acquire source bytes and rerun"
          : (sourceCheck as any)?.error
            ? "BLOCK: recover source file"
            : "PLAN: copy byte-for-byte, verify SHA256 at private target",
      revokeLegacyAccess: !!row.url,
    });
  }
  const blockers = inventory.filter(x => x.action.startsWith("BLOCK")).length;
  console.log(
    JSON.stringify(
      {
        readOnly: true,
        sourceDatabase: "explicit DATABASE_URL (redacted)",
        targetTenant: tenantId || null,
        targetRoot,
        rows: inventory.length,
        blockers,
        readyForCutover: false,
        requiredManualGates: [
          "Review source is exactly one company",
          "Restore database into dedicated schema/account; apply all migrations",
          "Copy and checksum every file including deleted/historical rows",
          "Resolve every external/missing reference and rewrite reviewed URL-only records",
          "Revoke old public objects, signed URLs and CDN access; verify old URLs fail",
          "Verify membership, roles, sessions and company host isolation before routing traffic",
        ],
        inventory,
      },
      null,
      2
    )
  );
  if (blockers) process.exitCode = 2;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)
  main().catch(() => {
    console.error(
      "Preflight failed. Verify explicit source credentials/schema, registry and absolute paths. No data was changed."
    );
    process.exitCode = 1;
  });
