import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import type mysql from "mysql2/promise";
import {
  controlEnabled,
  controlPool,
  countCompanies,
  insertCompany,
  listCompanyIds,
  recordTermsAcceptances,
  removeUnservedCompany,
} from "../control/store";
import {
  createCompanyDatabase,
  databaseNameFor,
  dropCompanyDatabase,
  migrateCompanyDatabase,
  newSecret,
} from "../provisioning";
import { escapeHtml, mailEnabled, sendMail } from "../services/mail";
import { legalDocumentExists, type LegalDocument } from "./legal";
import { reloadTenants } from "../tenantRegistry";

/**
 * Self-serve signup: a new company goes from a web form to a working workspace with no operator.
 *
 *   1. The form is checked and stored, with the acceptance of each legal document.
 *   2. The person proves they own the email address (a link), unless the server has no email and
 *      relies on an access code instead.
 *   3. The company's schema, restricted account and tables are created, and the company is added
 *      to the control database on a trial. The running server picks it up without a restart.
 *   4. The first sign-in with the same provider-verified email becomes the administrator.
 *
 * Any failure removes what this signup created and leaves the name free to try again.
 */
export type SignupSettings = {
  platformHost: string;
  baseDomain: string;
  provisioningUrl: string;
  accessCode: string | null;
  maxCompanies: number;
  trialDays: number;
  dataDir: string;
  oidc: { issuer: string; clientId: string; clientSecret: string };
  documents: { key: string; label: string; url: string }[];
  termsVersion: string;
  emailVerification: boolean;
};

const HOST = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/;

export const platformHost = (env: NodeJS.ProcessEnv = process.env) =>
  env.PLATFORM_HOST?.trim().toLowerCase() || null;

/** The signup settings, or the reason signup is closed. Every gap closes signup; nothing is guessed. */
export function signupSettings(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; settings: SignupSettings } | { ok: false; reason: string } {
  const value = (key: string) => env[key]?.trim() || "";
  if (value("SIGNUP_ENABLED").toLowerCase() !== "true")
    return { ok: false, reason: "SIGNUP_ENABLED is not true" };
  if (env.SHARED_HOSTING !== "true" || !controlEnabled(env))
    return {
      ok: false,
      reason: "signup needs SHARED_HOSTING=true and CONTROL_DATABASE_URL",
    };
  // The three documents default to the copies this server publishes on the platform host.
  const documentUrl = (key: string, doc: LegalDocument) =>
    value(key) ||
    (value("PLATFORM_HOST") && legalDocumentExists(doc, env)
      ? `https://${value("PLATFORM_HOST").toLowerCase()}/legal/${doc}`
      : "");
  const urls: Record<string, string> = {
    TERMS_URL: documentUrl("TERMS_URL", "terms"),
    PRIVACY_URL: documentUrl("PRIVACY_URL", "privacy"),
    DPA_URL: documentUrl("DPA_URL", "dpa"),
  };
  const missing = [
    "PLATFORM_HOST",
    "TENANT_BASE_DOMAIN",
    "PROVISIONING_DATABASE_URL",
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "TERMS_VERSION",
  ]
    .filter(key => !value(key))
    .concat(Object.keys(urls).filter(key => !urls[key]));
  if (missing.length)
    return { ok: false, reason: `missing ${missing.join(", ")}` };
  const host = value("PLATFORM_HOST").toLowerCase();
  const baseDomain = value("TENANT_BASE_DOMAIN").toLowerCase();
  if (!HOST.test(host) || !HOST.test(baseDomain))
    return {
      ok: false,
      reason: "PLATFORM_HOST and TENANT_BASE_DOMAIN must be plain hostnames",
    };
  for (const key of ["TERMS_URL", "PRIVACY_URL", "DPA_URL", "OIDC_ISSUER"]) {
    let url: URL | undefined;
    try {
      url = new URL(urls[key] ?? value(key));
    } catch {
      /* reported below */
    }
    if (url?.protocol !== "https:")
      return { ok: false, reason: `${key} must be an https:// address` };
  }
  const emailVerification = mailEnabled();
  const accessCode = value("SIGNUP_ACCESS_CODE") || null;
  if (!emailVerification && !accessCode)
    return {
      ok: false,
      reason:
        "signup needs either email (SMTP_URL and MAIL_FROM) to verify addresses or SIGNUP_ACCESS_CODE",
    };
  if (accessCode && accessCode.length < 12)
    return {
      ok: false,
      reason: "SIGNUP_ACCESS_CODE must be at least 12 characters",
    };
  const whole = (key: string, fallback: number, min: number, max: number) => {
    const n = Number(value(key) || fallback);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    ok: true,
    settings: {
      platformHost: host,
      baseDomain,
      provisioningUrl: value("PROVISIONING_DATABASE_URL"),
      accessCode,
      // Default sized to what one MySQL server holds at 5 connections per company per process
      // (docs/SHARED_HOSTING.md capacity table). Raise it only after raising max_connections.
      maxCompanies: whole("SIGNUP_MAX_COMPANIES", 12, 1, 500),
      trialDays: whole("TRIAL_DAYS", 14, 1, 90),
      dataDir: env.LOCAL_DATA_DIR || "/data",
      oidc: {
        issuer: value("OIDC_ISSUER"),
        clientId: value("OIDC_CLIENT_ID"),
        clientSecret: value("OIDC_CLIENT_SECRET"),
      },
      documents: [
        { key: "terms", label: "Terms of Service", url: urls.TERMS_URL },
        { key: "privacy", label: "Privacy Policy", url: urls.PRIVACY_URL },
        {
          key: "dpa",
          label: "Data Processing Agreement",
          url: urls.DPA_URL,
        },
      ],
      termsVersion: value("TERMS_VERSION").slice(0, 64),
      emailVerification,
    },
  };
}

/** Names that would be confused with the service itself, or are needed for it later. */
const RESERVED = new Set(
  `www app api admin signup login auth sso billing pay mail email smtp ftp status support help docs
   blog static assets cdn files storage platform control root system internal test demo staging dev
   pilot steelbuild steelbuildpro`.split(/\s+/)
);

export type SignupInput = {
  companyName: string;
  slug: string;
  email: string;
};
export type FieldErrors = Partial<
  Record<
    "companyName" | "slug" | "email" | "terms" | "accessCode" | "form",
    string
  >
>;

export function validateSignupInput(
  raw: Record<string, unknown>,
  settings: SignupSettings
): { input: SignupInput; errors: FieldErrors } {
  const field = (key: string) =>
    typeof raw[key] === "string" ? (raw[key] as string).trim() : "";
  const input = {
    companyName: field("companyName").replace(/\s+/g, " "),
    slug: field("slug").toLowerCase(),
    email: field("email").toLowerCase(),
  };
  const errors: FieldErrors = {};
  if (input.companyName.length < 2 || input.companyName.length > 120)
    errors.companyName = "Enter the company name (2 to 120 characters).";
  const bare = input.slug.replace(/-/g, "");
  if (
    !/^[a-z][a-z0-9-]*[a-z0-9]$/.test(input.slug) ||
    input.slug.includes("--") ||
    bare.length < 3 ||
    bare.length > 29 ||
    input.slug.length > 40
  )
    errors.slug =
      "Use 3 to 29 lowercase letters and digits, starting with a letter. Hyphens are allowed between them.";
  else if (
    RESERVED.has(input.slug) ||
    RESERVED.has(bare) ||
    `${input.slug}.${settings.baseDomain}` === settings.platformHost ||
    (process.env.PLATFORM_ALIASES ?? "")
      .split(",")
      .map(h => h.trim().toLowerCase())
      .includes(`${input.slug}.${settings.baseDomain}`)
  )
    errors.slug = "That address is reserved. Choose another.";
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) ||
    input.email.length > 254
  )
    errors.email = "Enter a valid email address.";
  if (raw.acceptTerms !== "yes")
    errors.terms = "You must accept the documents to create an account.";
  if (settings.accessCode) {
    const given = Buffer.from(field("accessCode"));
    const expected = Buffer.from(settings.accessCode);
    // Compare digests so the length of the code is not revealed by timing.
    const same = createHash("sha256")
      .update(given)
      .digest()
      .equals(createHash("sha256").update(expected).digest());
    if (!same) errors.accessCode = "That access code is not valid.";
  }
  return { input, errors };
}

export type SignupStatus =
  | "pending_verification"
  | "provisioning"
  | "ready"
  | "failed"
  | "expired";
type SignupRow = mysql.RowDataPacket & {
  id: number;
  companyId: string;
  companyName: string;
  email: string;
  status: SignupStatus;
  step: string;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** A name is taken if any company, or any signup still in flight, would use the same schema name. */
export async function slugAvailable(slug: string) {
  const name = databaseNameFor(slug);
  if ((await listCompanyIds()).some(id => databaseNameFor(id) === name))
    return false;
  const [rows] = await controlPool().query<mysql.RowDataPacket[]>(
    "SELECT companyId FROM signups WHERE status IN ('pending_verification','provisioning')"
  );
  return !rows.some(row => databaseNameFor(row.companyId) === name);
}

const PENDING_HOURS = 24;
const STUCK_MINUTES = 15;

export async function startSignup(
  settings: SignupSettings,
  input: SignupInput,
  meta: { ip: string | null; userAgent: string | null }
): Promise<
  | { ok: true; token: string; next: "verify_email" | "provisioning" }
  | { ok: false; errors: FieldErrors }
> {
  if ((await countCompanies()) >= settings.maxCompanies)
    return {
      ok: false,
      errors: {
        form: "New accounts are paused for now. Please try again later.",
      },
    };
  if (!(await slugAvailable(input.slug)))
    return {
      ok: false,
      errors: { slug: "That address is already taken. Choose another." },
    };
  const token = randomBytes(32).toString("base64url");
  const status: SignupStatus = settings.emailVerification
    ? "pending_verification"
    : "provisioning";
  const [result] = await controlPool().query<mysql.ResultSetHeader>(
    `INSERT INTO signups (tokenHash, companyId, companyName, email, status, step, ip)
     VALUES (?,?,?,?,?,?,?)`,
    [
      hashToken(token),
      input.slug,
      input.companyName,
      input.email,
      status,
      "received",
      meta.ip?.slice(0, 64) ?? null,
    ]
  );
  const acceptedAt = new Date();
  await recordTermsAcceptances(
    settings.documents.map(document => ({
      companyId: input.slug,
      signupId: result.insertId,
      email: input.email,
      document: document.key,
      version: settings.termsVersion,
      acceptedAt,
      ip: meta.ip,
      userAgent: meta.userAgent,
    }))
  );
  if (!settings.emailVerification) {
    void provisionSignup(settings, result.insertId);
    return { ok: true, token, next: "provisioning" };
  }
  const link = `https://${settings.platformHost}/signup/verify?token=${token}`;
  const sent = await sendMail({
    to: input.email,
    subject: "Confirm your email to create your SteelBuild Pro workspace",
    text: [
      `Confirm this address to create the SteelBuild Pro workspace for ${input.companyName}:`,
      "",
      link,
      "",
      `The link works for ${PENDING_HOURS} hours. If you did not ask for this, ignore this email and nothing is created.`,
    ].join("\n"),
    html: `<p>Confirm this address to create the SteelBuild Pro workspace for <strong>${escapeHtml(input.companyName)}</strong>.</p><p><a href="${escapeHtml(link)}">Confirm and create the workspace</a></p><p>The link works for ${PENDING_HOURS} hours. If you did not ask for this, ignore this email and nothing is created.</p>`,
  }).catch(() => false);
  if (!sent) {
    await controlPool().query(
      "UPDATE signups SET status='failed', error=? WHERE id=?",
      ["The confirmation email could not be sent", result.insertId]
    );
    return {
      ok: false,
      errors: {
        form: "We could not send the confirmation email. Check the address and try again.",
      },
    };
  }
  return { ok: true, token, next: "verify_email" };
}

/** The email link. Starts provisioning exactly once however many times the link is opened. */
export async function verifySignup(settings: SignupSettings, token: string) {
  const [result] = await controlPool().query<mysql.ResultSetHeader>(
    `UPDATE signups SET status='provisioning', step='verified'
     WHERE tokenHash=? AND status='pending_verification'
       AND createdAt > (NOW() - INTERVAL ${PENDING_HOURS} HOUR)`,
    [hashToken(token)]
  );
  if (result.affectedRows === 1) {
    const [rows] = await controlPool().query<SignupRow[]>(
      "SELECT id FROM signups WHERE tokenHash=?",
      [hashToken(token)]
    );
    void provisionSignup(settings, rows[0].id);
  }
  return signupStatus(settings, token);
}

export async function signupStatus(settings: SignupSettings, token: string) {
  const [rows] = await controlPool().query<SignupRow[]>(
    "SELECT * FROM signups WHERE tokenHash=? LIMIT 1",
    [hashToken(token)]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    status: row.status,
    step: row.step,
    companyName: row.companyName,
    email: row.email,
    error: row.error,
    address: `https://${row.companyId}.${settings.baseDomain}/`,
  };
}

/** One company is built at a time; a burst of signups queues instead of piling onto the database. */
let queue: Promise<unknown> = Promise.resolve();
export const signupsIdle = () => queue.then(() => undefined);

export function provisionSignup(settings: SignupSettings, signupId: number) {
  const run = queue.then(() => provision(settings, signupId));
  queue = run.catch(() => undefined);
  return run;
}

type Hooks = {
  migrate: typeof migrateCompanyDatabase;
  reload: typeof reloadTenants;
};
let hooks: Hooks = { migrate: migrateCompanyDatabase, reload: reloadTenants };
/** Tests only. */
export function setSignupHooks(replacement?: Partial<Hooks>) {
  hooks = {
    migrate: migrateCompanyDatabase,
    reload: reloadTenants,
    ...replacement,
  };
}

async function provision(settings: SignupSettings, signupId: number) {
  const pool = controlPool();
  const [rows] = await pool.query<SignupRow[]>(
    "SELECT * FROM signups WHERE id=? AND status='provisioning'",
    [signupId]
  );
  const signup = rows[0];
  if (!signup) return;
  const id = signup.companyId;
  const name = databaseNameFor(id);
  const step = (value: string) =>
    pool.query("UPDATE signups SET step=? WHERE id=?", [value, signupId]);
  let databaseCreated = false;
  let registered = false;
  try {
    await step("creating_database");
    const databaseUrl = await createCompanyDatabase(
      settings.provisioningUrl,
      name,
      { setting: "PROVISIONING_DATABASE_URL", exclusive: true, attempts: 1 }
    );
    databaseCreated = true;
    await step("database_created");
    await hooks.migrate(databaseUrl);
    await step("registering");
    await insertCompany({
      id,
      name: signup.companyName,
      hosts: [`${id}.${settings.baseDomain}`],
      storageRoot: path.join(settings.dataDir, "companies", id),
      config: {
        databaseUrl,
        env: {
          APP_ID: `steelbuild-${id}`,
          SESSION_SECRET: newSecret(48),
          OIDC_ISSUER: settings.oidc.issuer,
          OIDC_CLIENT_ID: settings.oidc.clientId,
          OIDC_CLIENT_SECRET: settings.oidc.clientSecret,
          BOOTSTRAP_ADMIN_EMAIL: signup.email,
        },
      },
      plan: "trial",
      subscriptionStatus: "trialing",
      trialEndsAt: new Date(Date.now() + settings.trialDays * 86_400_000),
      billingEmail: signup.email,
    });
    registered = true;
    const reloaded = await hooks.reload();
    if (reloaded.rejected.includes(id))
      throw new Error("The new workspace did not pass its startup checks");
    await pool.query(
      "UPDATE signups SET status='ready', step='ready', error=NULL WHERE id=?",
      [signupId]
    );
    console.log(JSON.stringify({ event: "signup_ready", tenantId: id }));
  } catch (error) {
    // Messages raised in this path are written by this codebase and carry no credentials.
    const reason = error instanceof Error ? error.message : "failed";
    console.warn(
      JSON.stringify({ event: "signup_failed", tenantId: id, reason })
    );
    const cleaned = await undo(settings, id, { databaseCreated, registered });
    await pool
      .query("UPDATE signups SET status='failed', step=?, error=? WHERE id=?", [
        cleaned ? "cleaned_up" : "cleanup_needed",
        "The workspace could not be created. Nothing was charged; please try again.",
        signupId,
      ])
      .catch(() => undefined);
  }
}

/** Removes only what this signup is known to have created. Returns false if anything is left behind. */
async function undo(
  settings: SignupSettings,
  id: string,
  made: { databaseCreated: boolean; registered: boolean }
) {
  try {
    if (made.registered) {
      await removeUnservedCompany(id);
      await hooks.reload().catch(() => undefined);
    }
    if (made.databaseCreated)
      await dropCompanyDatabase(settings.provisioningUrl, databaseNameFor(id));
    return true;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "signup_cleanup_failed",
        tenantId: id,
        reason: error instanceof Error ? error.message : "failed",
      })
    );
    return false;
  }
}

/**
 * Housekeeping, run on a timer: unconfirmed signups expire, and a signup whose server stopped
 * mid-build is closed out. Its database is removed only when the record proves this signup created
 * it (step "database_created" or later) and no company is registered under that name.
 */
export async function sweepSignups(settings: SignupSettings) {
  const pool = controlPool();
  await pool.query(
    `UPDATE signups SET status='expired'
     WHERE status='pending_verification' AND createdAt < (NOW() - INTERVAL ${PENDING_HOURS} HOUR)`
  );
  const [stuck] = await pool.query<SignupRow[]>(
    `SELECT * FROM signups
     WHERE status='provisioning' AND updatedAt < (NOW() - INTERVAL ${STUCK_MINUTES} MINUTE)`
  );
  for (const signup of stuck) {
    const registered = (await listCompanyIds()).some(
      id => databaseNameFor(id) === databaseNameFor(signup.companyId)
    );
    if (registered) {
      // The server stopped after the company was registered: the work is done.
      await pool.query(
        "UPDATE signups SET status='ready', step='ready' WHERE id=? AND status='provisioning'",
        [signup.id]
      );
      continue;
    }
    const ours = ["database_created", "registering"].includes(signup.step);
    const cleaned = ours
      ? await undo(settings, signup.companyId, {
          databaseCreated: true,
          registered: false,
        })
      : signup.step !== "creating_database";
    await pool.query(
      "UPDATE signups SET status='failed', step=?, error=? WHERE id=? AND status='provisioning'",
      [
        cleaned ? "cleaned_up" : "cleanup_needed",
        "The workspace could not be created. Please try again.",
        signup.id,
      ]
    );
  }
  return stuck.length;
}
