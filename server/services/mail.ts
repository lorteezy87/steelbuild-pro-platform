import nodemailer from "nodemailer";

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

export const mailEnabled = () => {
  try {
    return mailConfig() !== null;
  } catch {
    return false;
  }
};

export type Mail = { to: string; subject: string; text: string; html?: string };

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
  const config = mailConfig();
  if (!config) return false;
  await transportFactory(config.url).sendMail({
    from: config.from,
    to: oneLine(mail.to),
    subject: oneLine(mail.subject).slice(0, 200),
    text: mail.text,
    html: mail.html,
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
