import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/**
 * Company secrets (database password, session secret, sign-in client secret) are sealed before they
 * are stored in the control database, so a copy of that database alone does not expose any company.
 *
 * The key comes from CONTROL_SECRET_KEY. When that is not set, a key is generated once and kept in
 * the private data directory (owner-only), which is how the registry file was protected before.
 *
 * A key on disk ties the server to that one disk: a second app process without the same volume would
 * make a different key and could open no company. REQUIRE_CONFIGURED_SECRETS=true refuses the disk
 * key outright, and is what a server with more than one process should run with.
 */
export type ControlKeySource = "configuration" | "file";

/** Where the key comes from, without reading it. */
export const controlKeySource = (
  env: NodeJS.ProcessEnv = process.env
): ControlKeySource =>
  env.CONTROL_SECRET_KEY?.trim() ? "configuration" : "file";

let cached: { source: string; key: Buffer } | undefined;

export function controlKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const configured = env.CONTROL_SECRET_KEY?.trim();
  const file = path.join(
    env.LOCAL_DATA_DIR || "/data",
    "private",
    "control.key"
  );
  const source = configured ? `env:${configured}` : `file:${file}`;
  if (cached?.source === source) return cached.key;
  let material: string;
  if (configured) {
    if (configured.length < 32)
      throw new Error("CONTROL_SECRET_KEY must be at least 32 characters");
    material = configured;
  } else if (
    env.REQUIRE_CONFIGURED_SECRETS?.trim() === "true" ||
    env.DISKLESS?.trim() === "true"
  ) {
    throw new Error(
      `CONTROL_SECRET_KEY must be set: ${env.DISKLESS?.trim() === "true" ? "DISKLESS" : "REQUIRE_CONFIGURED_SECRETS"} is on, so the key may not be kept on this server's disk`
    );
  } else if (existsSync(file)) {
    material = readFileSync(file, "utf8").trim();
    if (material.length < 32)
      throw new Error("The control key file is damaged");
  } else {
    material = randomBytes(48).toString("base64url");
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    // "wx": never overwrite a key another process created a moment ago.
    try {
      writeFileSync(file, material + "\n", { mode: 0o600, flag: "wx" });
      chmodSync(file, 0o600);
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw error;
      material = readFileSync(file, "utf8").trim();
    }
  }
  const key = createHash("sha256").update(material).digest();
  cached = { source, key };
  return key;
}

export function seal(value: unknown, key: Buffer = controlKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

export function unseal<T>(sealed: string, key: Buffer = controlKey()): T {
  const [version, iv, tag, body] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !body)
    throw new Error("Sealed company configuration is not readable");
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(body, "base64url")),
        decipher.final(),
      ]).toString("utf8")
    ) as T;
  } catch {
    // Wrong key or altered data. Never echo the input.
    throw new Error(
      "Sealed company configuration cannot be opened with the current control key"
    );
  }
}
