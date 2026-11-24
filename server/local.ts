import {
  randomBytes,
  scrypt,
  scryptSync,
  timingSafeEqual,
  createHmac,
} from "node:crypto";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Express } from "express";
import { parse as parseCookieHeader } from "cookie";
import mysql from "mysql2/promise";
import { sdk } from "./_core/sdk";
import { localStorageScope } from "./security/localStorageScope";
import { requireJobModule } from "./security/guard";
import { COOKIE_NAME } from "../shared/const";
import { getSessionCookieOptions } from "./_core/cookies";

export const isLocal = () => process.env.LOCAL_MODE === "true";
/**
 * Self-hosted mode: local password auth/storage served on a public HTTPS origin
 * (e.g. Railway). Enabled only when LOCAL_MODE=true AND PUBLIC_ORIGIN is set.
 * Without PUBLIC_ORIGIN the desktop edition stays loopback-only, unchanged.
 */
export function publicOrigin(): string | null {
  const raw = process.env.PUBLIC_ORIGIN?.trim();
  if (!isLocal() || !raw) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:")
    throw new Error("PUBLIC_ORIGIN must be an https:// origin");
  return url.origin;
}
export const isSelfHosted = () => publicOrigin() !== null;
export const localRoot = () =>
  path.resolve(process.env.LOCAL_DATA_DIR || "local-data");
export function filePath(key: string) {
  if (
    !key ||
    key.includes("\\") ||
    /^[A-Za-z]:/.test(key) ||
    key.split("/").some(p => !p || p === "." || p === "..") ||
    path.isAbsolute(key)
  )
    throw new Error("Invalid storage key");
  const root = path.join(localRoot(), "uploads");
  const target = path.resolve(root, key);
  if (!target.startsWith(root + path.sep))
    throw new Error("Invalid storage key");
  return target;
}
export function hashPassword(
  password: string,
  salt = randomBytes(16).toString("hex")
) {
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function checkPassword(password: string, encoded: string) {
  const [salt, hash] = encoded.split(":");
  if (!salt || !hash || hash.length !== 128) return false;
  return timingSafeEqual(
    Buffer.from(hash, "hex"),
    scryptSync(password, salt, 64)
  );
}
const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number
) => Promise<Buffer>;
/**
 * Same format as hashPassword, computed off the event loop. scrypt takes tens of milliseconds of CPU;
 * the synchronous form stalls every other request on the server while one person signs in.
 */
export async function hashPasswordAsync(
  password: string,
  salt = randomBytes(16).toString("hex")
) {
  return `${salt}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}
export async function checkPasswordAsync(password: string, encoded: string) {
  const [salt, hash] = encoded.split(":");
  if (!salt || !hash || hash.length !== 128) return false;
  return timingSafeEqual(
    Buffer.from(hash, "hex"),
    await scryptAsync(password, salt, 64)
  );
}
export function storageSignature(key: string, expires: string) {
  return createHmac("sha256", process.env.LOCAL_SESSION_SECRET!)
    .update(`${key}\n${expires}`)
    .digest("hex");
}
const KNOWN_DEVICE_COOKIE = "sb_known_device";
const KNOWN_DEVICE_MS = 180 * 86400000;
/**
 * Proof that this browser has signed in here before: an expiry plus an HMAC under the session secret. It grants
 * nothing except exemption from the site-wide sign-in ceiling, so a flood of bad sign-ins from many addresses
 * cannot lock the real users out. The per-address limit still applies to it.
 */
export function knownDeviceToken(expires: number) {
  return `${expires}.${createHmac("sha256", process.env.LOCAL_SESSION_SECRET!).update(`known-device\n${expires}`).digest("hex")}`;
}
export function isKnownDevice(value: string | undefined, now = Date.now()) {
  const [expires, signature] = (value || "").split(".");
  if (
    !expires ||
    !signature ||
    !/^\d{1,16}$/.test(expires) ||
    Number(expires) <= now
  )
    return false;
  const expected = knownDeviceToken(Number(expires)).split(".")[1];
  return (
    signature.length === expected.length &&
    timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
  );
}
export async function prepareLocal(app: Express) {
  if (!isLocal()) return;
  await mkdir(localRoot(), { recursive: true });
  const origin = publicOrigin();
  if (origin && !process.env.SETUP_TOKEN)
    console.warn(
      "[self-hosted] SETUP_TOKEN is not set; first-administrator setup is disabled until it is."
    );
  const secretFile = path.join(localRoot(), "session-secret");
  if (
    process.env.LOCAL_SESSION_SECRET &&
    process.env.LOCAL_SESSION_SECRET.length >= 32
  ) {
    /* provided by host environment */
  } else
    try {
      process.env.LOCAL_SESSION_SECRET = await readFile(secretFile, "utf8");
    } catch (error: any) {
      if (error.code !== "ENOENT") throw error;
      const secret = randomBytes(48).toString("hex");
      await writeFile(secretFile, secret, { flag: "wx", mode: 0o600 });
      process.env.LOCAL_SESSION_SECRET = secret;
    }
  const pool = mysql.createPool(process.env.DATABASE_URL!);
  await pool.query(
    `CREATE TABLE IF NOT EXISTS local_credentials (userId INT PRIMARY KEY, email VARCHAR(320) NOT NULL UNIQUE, passwordHash VARCHAR(180) NOT NULL)`
  );
  if (origin) {
    // Self-hosted: exactly one public HTTPS origin behind the host's TLS proxy.
    const host = new URL(origin).host;
    app.set("trust proxy", 1);
    app.use((req, res, next) => {
      if (req.path === "/api/health") return next();
      // Internal signed-storage fetches (storageGetSignedUrl) arrive over loopback; the route itself verifies the signature.
      const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress || ""
      );
      if (
        loopback &&
        req.path.startsWith("/manus-storage/") &&
        req.get("host")?.startsWith("127.0.0.1:")
      )
        return next();
      if (req.get("host") !== host)
        return void res.status(403).send("Unknown host");
      const requestOrigin = req.get("origin");
      if (requestOrigin && requestOrigin !== origin)
        return void res.status(403).send("Cross-origin request rejected");
      // The policy is limited to directives that cannot affect how the app draws (no script/style rules yet);
      // stored-file responses replace it with their own stricter sandbox policy.
      res.set({
        "Strict-Transport-Security": "max-age=31536000",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "same-origin",
        "Content-Security-Policy":
          "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
      });
      next();
    });
  } else {
    // Local mode is deliberately loopback-only, including Host and Origin validation.
    app.use((req, res, next) => {
      if (!["localhost", "127.0.0.1", "[::1]"].includes(req.hostname))
        return void res.status(403).send("Local access only");
      const origin = req.get("origin");
      if (origin && origin !== `${req.protocol}://${req.get("host")}`)
        return void res.status(403).send("Cross-origin request rejected");
      next();
    });
  }
  app.get("/api/local/status", async (_req, res) => {
    try {
      const [rows] = await pool.query<any[]>(
        "SELECT userId FROM local_credentials LIMIT 1"
      );
      res.json({ setup: rows.length === 0, setupTokenRequired: !!origin });
    } catch {
      res.status(503).json({ error: "Local database unavailable" });
    }
  });
  // Per-client limit (10/min) plus a global ceiling (60/min). Desktop: one client.
  // Browsers that have signed in before are exempt from the global ceiling only (see knownDeviceToken).
  const attemptsByClient = new Map<string, number[]>();
  let globalAttempts: number[] = [];
  app.post("/api/local/login", async (req, res) => {
    const now = Date.now();
    const client = origin ? req.ip || "unknown" : "local";
    const mine = (attemptsByClient.get(client) || []).filter(
      t => now - t < 60_000
    );
    globalAttempts = globalAttempts.filter(t => now - t < 60_000);
    const known = isKnownDevice(
      parseCookieHeader(req.headers.cookie || "")[KNOWN_DEVICE_COOKIE],
      now
    );
    if (mine.length >= 10 || (!known && globalAttempts.length >= 60))
      return void res
        .status(429)
        .json({ error: "Too many attempts. Try again in a minute." });
    mine.push(now);
    globalAttempts.push(now);
    attemptsByClient.set(client, mine);
    if (attemptsByClient.size > 5000) attemptsByClient.clear();
    const attempts = { reset: () => attemptsByClient.delete(client) };
    const { password, name } = req.body;
    const email =
      typeof req.body.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 320 ||
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 256
    )
      return void res.status(400).json({
        error: "Enter a valid email and a password of 12–256 characters.",
      });
    const conn = await pool.getConnection().catch(() => null);
    if (!conn)
      return void res
        .status(503)
        .json({ error: "Local database unavailable. Restart the app." });
    try {
      await conn.query("SET time_zone = '+00:00'");
      const [lock] = await conn.query<any[]>(
        "SELECT GET_LOCK('steelbuild_local_setup', 10) AS acquired"
      );
      if (lock[0]?.acquired !== 1)
        return void res
          .status(503)
          .json({ error: "Account setup is busy. Try again." });
      const [all] = await conn.query<any[]>(
        "SELECT userId FROM local_credentials LIMIT 1"
      );
      if (!all.length) {
        if (origin) {
          const expected = process.env.SETUP_TOKEN || "";
          const given =
            typeof req.body.setupToken === "string" ? req.body.setupToken : "";
          const ok =
            expected.length >= 16 &&
            given.length === expected.length &&
            timingSafeEqual(Buffer.from(given), Buffer.from(expected));
          if (!ok)
            return void res
              .status(403)
              .json({ error: "Setup code is missing or incorrect." });
        }
        if (typeof name !== "string" || !name.trim() || name.length > 200)
          return void res.status(400).json({
            error: "Enter your name to create the local administrator.",
          });
        await conn.beginTransaction();
        const openId = `desktop:${randomBytes(16).toString("hex")}`;
        const [insert] = await conn.execute<any>(
          "INSERT INTO users (openId,name,email,loginMethod,role,accessType) VALUES (?,?,?,'password','admin','full')",
          [openId, name.trim(), email]
        );
        await conn.execute(
          "INSERT INTO local_credentials (userId,email,passwordHash) VALUES (?,?,?)",
          [insert.insertId, email, await hashPasswordAsync(password)]
        );
        await conn.commit();
      }
      const [rows] = await conn.execute<any[]>(
        "SELECT c.passwordHash,u.* FROM local_credentials c JOIN users u ON u.id=c.userId WHERE c.email=?",
        [email]
      );
      const user = rows[0];
      if (
        !user ||
        !(await checkPasswordAsync(password, user.passwordHash)) ||
        !user.isActive ||
        user.accessType === "passive"
      )
        return void res.status(401).json({
          error: "Email or password is incorrect, or the account is disabled.",
        });
      const token = await sdk.createSessionToken(user.openId, {
        name: user.name,
        expiresInMs: 7 * 86400000,
      });
      res.cookie(COOKIE_NAME, token, {
        ...getSessionCookieOptions(req),
        maxAge: 7 * 86400000,
      });
      res.cookie(KNOWN_DEVICE_COOKIE, knownDeviceToken(now + KNOWN_DEVICE_MS), {
        ...getSessionCookieOptions(req),
        maxAge: KNOWN_DEVICE_MS,
      });
      attempts.reset();
      res.json({ ok: true });
    } catch (error) {
      await conn.rollback();
      console.error("[local login]", error);
      res
        .status(500)
        .json({ error: "Unable to sign in. Check the local server log." });
    } finally {
      await conn.query("SELECT RELEASE_LOCK('steelbuild_local_setup')");
      conn.release();
    }
  });
  app.get("/manus-storage/*", async (req, res) => {
    try {
      const key = (req.params as Record<string, string>)["0"];
      const expires = String(req.query.expires || "");
      const sig = String(req.query.sig || "");
      const expected = storageSignature(key, expires);
      const signed =
        /^\d+$/.test(expires) &&
        Number(expires) > Date.now() &&
        Number(expires) < Date.now() + 310000 &&
        sig.length === expected.length &&
        timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
      if (!signed) {
        // Imports must pass job access / soft-delete checks on /api/model-imports/:id/file.
        // Only that route's short-lived signed internal fetch may use this storage alias.
        if (/^projects\/[^/]+\/model-imports\//.test(key))
          return void res.sendStatus(404);
        const user = await sdk.authenticateRequest(req);
        if (!user.isActive || user.accessType === "passive")
          return void res.sendStatus(403);
        const scope = localStorageScope(key);
        if (!scope) return void res.sendStatus(404);
        if (scope !== "company") {
          try {
            await requireJobModule({ user, req }, scope.projectId);
          } catch {
            return void res.sendStatus(403);
          }
        }
      }
      res.set({
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
      });
      res.sendFile(filePath(key), error => {
        if (error && !res.headersSent) res.sendStatus(404);
      });
    } catch {
      res.sendStatus(401);
    }
  });
}
