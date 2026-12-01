import nodemailer from "nodemailer";
import { isSuppressed } from "./emailSuppression";

/**
 * Outbound email over SMTP. Works with any provider that offers SMTP (Resend, Postmark, Amazon SES,
 * SendGrid, Mailgun, a company mail server): the provider is configuration, not code.
 *
 *   SMTP_URL   smtps://USER:PASSWORD@HOST:465   (or smtp://...:587 for STARTTLS)
 *   MAIL_FROM  "SteelBuild Pro <no-reply@your-domain.com>"   a sender the provider has verified
 *
 * Server-wide settings (process environment), not per company. With either missing, email is simply
 * off and callers fall back to what they did before.
 */

export type MailConfig = { url: string; from: string };

export function mailConfig(
  env: NodeJS.ProcessEnv = process.env
): MailConfig | null {
  const url = env.SMTP_URL?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!url || !from) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("SMTP_URL is not a valid URL");
  }
  if (!["smtp:", "smtps:"].includes(parsed.protocol) || !parsed.hostname)
    throw new Error("SMTP_URL must start with smtp:// or smtps://");
  // A sender containing a line break could inject extra headers.
  if (/[\r\n]/.test(from) || !/[^\s@<]+@[^\s@>]+\.[^\s@>]+/.test(from))
    throw new Error("MAIL_FROM must contain one email address");
  return { url, from };
}

/**
 * Microsoft 365 without a mailbox password: the server signs in as a registered application and
 * sends through Microsoft Graph. Used instead of SMTP when all three settings are present.
 *
 *   MS_GRAPH_TENANT_ID      Directory (tenant) ID of the Microsoft 365 organization
 *   MS_GRAPH_CLIENT_ID      Application (client) ID of the app registration
 *   MS_GRAPH_CLIENT_SECRET  A client secret of that registration
 *   MAIL_FROM               The mailbox to send as, for example "SteelBuild Pro <nick@your-domain.com>"
 *
 * The registration needs the Microsoft Graph application permission Mail.Send, with admin consent.
 */
export type GraphMailConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  from: string;
  sender: string;
};

export function graphMailConfig(
  env: NodeJS.ProcessEnv = process.env
): GraphMailConfig | null {
  const tenantId = env.MS_GRAPH_TENANT_ID?.trim();
  const clientId = env.MS_GRAPH_CLIENT_ID?.trim();
  const clientSecret = env.MS_GRAPH_CLIENT_SECRET?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!tenantId && !clientId && !clientSecret) return null;
  if (!tenantId || !clientId || !clientSecret || !from)
    throw new Error(
      "Microsoft email needs MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, MS_GRAPH_CLIENT_SECRET and MAIL_FROM together"
    );
  // The tenant goes into a URL path; allow only an ID or a domain name.
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(tenantId))
    throw new Error("MS_GRAPH_TENANT_ID must be a tenant ID or domain");
  const sender = /[^\s@<]+@[^\s@>]+\.[^\s@>]+/.exec(from)?.[0];
  if (/[\r\n]/.test(from) || !sender)
    throw new Error("MAIL_FROM must contain one email address");
  return { tenantId, clientId, clientSecret, from, sender };
}

/**
 * Resend over HTTPS instead of SMTP. Hosts such as Railway's Hobby plan block outbound mail ports
 * (25, 465, 587), so a Resend key is used through its web API on port 443. Taken from RESEND_API_KEY,
 * or from an SMTP_URL that points at smtp.resend.com (its password is the API key), so the same
 * setting works either way.
 */
export type ResendConfig = { apiKey: string; from: string };
export function resendConfig(
  env: NodeJS.ProcessEnv = process.env
): ResendConfig | null {
  const from = env.MAIL_FROM?.trim();
  let apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    try {
      const url = new URL(env.SMTP_URL?.trim() ?? "");
      if (url.hostname.toLowerCase() === "smtp.resend.com")
        apiKey = decodeURIComponent(url.password);
    } catch {
      /* not a Resend SMTP_URL */
    }
  }
  if (!apiKey) return null;
  if (!from) throw new Error("Resend email needs MAIL_FROM");
  if (/[\r\n]/.test(from) || !/[^\s@<]+@[^\s@>]+\.[^\s@>]+/.test(from))
    throw new Error("MAIL_FROM must contain one email address");
  if (!/^re_[A-Za-z0-9_-]{8,}$/.test(apiKey))
    throw new Error("The Resend API key is not in the expected form (re_...)");
  return { apiKey, from };
}

let resendFetch: typeof fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for Resend calls; pass null to restore it. */
export function setResendFetch(replacement: typeof fetch | null) {
  resendFetch = replacement ?? ((...args) => fetch(...args));
}

async function sendWithResend(config: ResendConfig, mail: Mail) {
  const sender = /[^\s@<]+@[^\s@>]+\.[^\s@>]+/.exec(config.from)![0];
  const name = mail.fromName ? displayName(mail.fromName) : "";
  const replyTo = validReplyTo(mail.replyTo);
  const response = await resendFetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: name ? `${name} <${sender}>` : config.from,
      to: [oneLine(mail.to)],
      subject: oneLine(mail.subject).slice(0, 200),
      text: mail.text,
      ...(mail.html ? { html: mail.html } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
      ...(mail.unsubscribeUrl
        ? {
            headers: {
              "List-Unsubscribe": `<${oneLine(mail.unsubscribeUrl)}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }
        : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      name?: string;
    } | null;
    // Resend's error name only (for example validation_error); never the body, which can echo the address.
    const error = new Error(
      `Resend refused the email (${payload?.name ?? response.status})`
    ) as Error & { code?: string };
    error.code = payload?.name ?? `HTTP_${response.status}`;
    throw error;
  }
}

export const mailEnabled = () => {
  try {
    return (
      graphMailConfig() !== null ||
      resendConfig() !== null ||
      mailConfig() !== null
    );
  } catch {
    return false;
  }
};

let graphFetch: typeof fetch = (...args) => fetch(...args);
let graphToken: { key: string; token: string; expiresAt: number } | undefined;
/** Test hook: replace fetch for Microsoft calls; pass null to restore it. Clears the cached token. */
export function setGraphFetch(replacement: typeof fetch | null) {
  graphFetch = replacement ?? ((...args) => fetch(...args));
  graphToken = undefined;
}

async function graphAccessToken(config: GraphMailConfig) {
  const key = `${config.tenantId}/${config.clientId}`;
  if (graphToken?.key === key && graphToken.expiresAt > Date.now() + 60_000)
    return graphToken.token;
  const response = await graphFetch(
    `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        scope: "https://graph.microsoft.com/.default",
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    }
  );
  const payload = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  } | null;
  if (!response.ok || !payload?.access_token)
    // Microsoft's short error code only (for example invalid_client); never the response body.
    throw new Error(
      `Microsoft sign-in for email failed (${payload?.error ?? response.status})`
    );
  graphToken = {
    key,
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 300) * 1000,
  };
  return graphToken.token;
}

async function sendWithGraph(config: GraphMailConfig, mail: Mail) {
  const token = await graphAccessToken(config);
  const response = await graphFetch(
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.sender)}/sendMail`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          subject: oneLine(mail.subject).slice(0, 200),
          body: mail.html
            ? { contentType: "HTML", content: mail.html }
            : { contentType: "Text", content: mail.text },
          toRecipients: [{ emailAddress: { address: oneLine(mail.to) } }],
          ...(validReplyTo(mail.replyTo)
            ? {
                replyTo: [
                  { emailAddress: { address: validReplyTo(mail.replyTo) } },
                ],
              }
            : {}),
        },
        saveToSentItems: false,
      }),
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (response.status === 401) graphToken = undefined;
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    throw new Error(
      `Microsoft refused the email (${payload?.error?.code ?? response.status})`
    );
  }
}

export type Mail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Shown as the sender's name, for example "Nick Lortz via SteelBuild Pro". The address stays MAIL_FROM. */
  fromName?: string;
  /** Where replies go, usually the person whose action sent the email. */
  replyTo?: string;
  /** One-click unsubscribe address (List-Unsubscribe); SMTP only, Microsoft does not allow the header. */
  unsubscribeUrl?: string;
};

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
/** A display name safe for a From header: one line, no quotes or angle brackets, at most 80 characters. */
export const displayName = (value: string) =>
  value
    .replace(/[\r\n"<>\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
const validReplyTo = (value?: string) => {
  const v = value?.trim();
  return v && EMAIL.test(v) ? v : undefined;
};

type Transport = { sendMail(message: object): Promise<unknown> };
const defaultTransport = (url: string): Transport =>
  nodemailer.createTransport(url, {
    // Never downgrade to an unencrypted session on port 587.
    requireTLS: !url.startsWith("smtps:"),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  } as object);
let transportFactory = defaultTransport;
/** Test hook: replace the SMTP transport; pass null to restore it. */
export function setMailTransportFactory(
  factory: ((url: string) => Transport) | null
) {
  transportFactory = factory ?? defaultTransport;
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

/**
 * Send one message. Returns false when email is not configured; throws when it is configured and the
 * provider refuses, so callers can decide whether that matters.
 */
export async function sendMail(mail: Mail): Promise<boolean> {
  // An address that bounced hard or complained is not emailed again (see emailSuppression.ts).
  if (await isSuppressed(mail.to)) {
    const error = new Error(
      "This address is blocked after a bounce or complaint"
    ) as Error & {
      code?: string;
    };
    error.code = "SUPPRESSED";
    throw error;
  }
  const graph = graphMailConfig();
  if (graph) {
    await sendWithGraph(graph, mail);
    return true;
  }
  const resend = resendConfig();
  if (resend) {
    await sendWithResend(resend, mail);
    return true;
  }
  const config = mailConfig();
  if (!config) return false;
  const sender = /[^\s@<]+@[^\s@>]+\.[^\s@>]+/.exec(config.from)![0];
  const name = mail.fromName ? displayName(mail.fromName) : "";
  const replyTo = validReplyTo(mail.replyTo);
  await transportFactory(config.url).sendMail({
    from: name ? { name, address: sender } : config.from,
    to: oneLine(mail.to),
    subject: oneLine(mail.subject).slice(0, 200),
    text: mail.text,
    html: mail.html,
    ...(replyTo ? { replyTo } : {}),
    ...(mail.unsubscribeUrl
      ? {
          headers: {
            "List-Unsubscribe": `<${oneLine(mail.unsubscribeUrl)}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }
      : {}),
  });
  return true;
}

export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!
  );
