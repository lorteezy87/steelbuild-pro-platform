# Outbound email

SteelBuild Pro sends email over SMTP, so any provider with SMTP works (Resend, Postmark, Amazon SES, SendGrid, Mailgun, or a company mail server). Email is off until both settings exist.

| Setting     | Example                                                                                      | Secret |
| ----------- | -------------------------------------------------------------------------------------------- | ------ |
| `SMTP_URL`  | `smtps://USER:PASSWORD@smtp.provider.com:465` (or `smtp://...:587`, which requires STARTTLS) | Yes    |
| `MAIL_FROM` | `SteelBuild Pro <no-reply@your-domain.com>`                                                  | No     |

These are server-wide settings, not per company. The sender address must be on a domain you have verified with the provider (SPF and DKIM records), or messages will be rejected or land in spam.

## Microsoft 365 (no mailbox password)

Microsoft is turning off password sign-in for SMTP, so a Microsoft 365 mailbox is used through
Microsoft Graph instead. When the three `MS_GRAPH_*` settings are present they are used and
`SMTP_URL` is ignored.

| Setting                  | Value                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `MS_GRAPH_TENANT_ID`     | Directory (tenant) ID                                                                       |
| `MS_GRAPH_CLIENT_ID`     | Application (client) ID                                                                     |
| `MS_GRAPH_CLIENT_SECRET` | A client secret of the app registration. Note its expiry date; email stops when it expires. |
| `MAIL_FROM`              | The mailbox to send as, for example `SteelBuild Pro <nick@steelbuild-pro.com>`              |

One-time setup in the Microsoft Entra admin center (entra.microsoft.com), signed in as an
administrator of the organization:

1. App registrations → New registration. Name: `SteelBuild Pro mail`. Single tenant. No redirect URI.
2. Copy the Application (client) ID and Directory (tenant) ID from the Overview page.
3. API permissions → Add a permission → Microsoft Graph → Application permissions → `Mail.Send` →
   Grant admin consent.
4. Certificates & secrets → New client secret. Copy the **Value** straight into Railway → Variables.
5. Recommended: limit the app to the one mailbox with an Exchange application access policy, because
   `Mail.Send` otherwise allows sending as any mailbox in the organization.

Messages are not saved to the mailbox's Sent Items. Not yet proven against a real Microsoft 365
organization; the code is tested against a stand-in for Microsoft's API.

## Live setup (steelbuild-pro.com, Resend)

The platform sends from one address on its own domain, for every company:
`MAIL_FROM` = `SteelBuild Pro <notifications@steelbuild-pro.com>`. Mail reaches any address on a
person's user profile (company domain, Gmail, Outlook). Each message shows who caused it
("Nick Lortz via SteelBuild Pro") and replies go to that person.

1. Resend → Domains → add `steelbuild-pro.com`. Its records are new names only: TXT
   `resend._domainkey`, CNAME `rsend` and CNAME `send` (DNS only). Existing MX and TXT records are
   not changed.
2. Resend → API keys → a key with **Sending access**, limited to `steelbuild-pro.com`.
3. Railway → web → Variables: `SMTP_URL` = `smtps://resend:<key>@smtp.resend.com:465` and
   `MAIL_FROM` as above.
4. Invite yourself and confirm the email arrives and is not marked as spam.

## What is sent

**Notifications.** Every in-app notification can also go by email: mentions, assignments,
approvals, RFI response due, late deliveries, delay-notice windows, drawing review and change order
status are emailed by default; scheduled reports and other updates stay in the app unless turned
on. Each person chooses per category in Settings → Notifications ("In the app", "By email"), plus
the daily digest by email. Administrators set the starting choice for everyone in Admin → User
defaults. A category switched off in the app is never emailed. Email is sent after the action is
saved, so a slow or failing provider never slows or fails the action.

**Stopping email.** Every notification email has a "Stop these emails" link (and one-click
unsubscribe in mail apps over SMTP). It turns off that one category for that one person. Opening the
link only shows a button, so link-scanning mail filters change nothing. Links are signed with the
company's session secret.

**Bounces:** hard bounces and complaints block the address; see "Bounces and complaints" below.

**Invitation links (shared hosting).** When an administrator creates an invitation, the join link is emailed to the invited address. The same link is still shown once to the administrator, so nothing depends on delivery: if the provider refuses the message, the invitation still exists and the administrator can copy the link. Emailing the link grants nothing by itself. The invited person must still sign in, and an administrator must still approve the claim.

Password reset, email verification and two-factor codes are sent by the sign-in provider, not by this application. See `SIGN_IN_PROVIDER.md`.

## Not verified here

Tested against a stand-in transport, not a live provider. After configuring a real provider, create one invitation to an address you control and confirm it arrives and is not marked as spam.

## Hosts that block mail ports (Railway Hobby)

Railway's Hobby plan blocks outbound SMTP (ports 25, 465, 587, 2525); connections time out (`ETIMEDOUT`).
When the key is a Resend key, the server sends through Resend's HTTPS API on port 443 instead:

- `RESEND_API_KEY=re_...`, or
- an existing `SMTP_URL=smtps://resend:re_...@smtp.resend.com:465` (its password is the API key; used as-is).

Other SMTP providers stay on SMTP and need a host that allows mail ports.

## Bounces and complaints

Resend reports hard bounces and spam complaints to `https://<PLATFORM_HOST>/api/email/resend/webhook`.
Those addresses go on `email_suppressions` in the control database and are never emailed again (sending
fails with code `SUPPRESSED`; an invitation still shows its copyable link). Temporary bounces are ignored.

Setup: Resend → Webhooks → Add endpoint, events `email.bounced` and `email.complained`; copy the signing
secret (`whsec_...`) into Railway as `RESEND_WEBHOOK_SECRET`. Without that variable the route answers 404.

To let an address receive email again:
`DELETE FROM email_suppressions WHERE email = 'name@example.com';`

## Push notifications (phones and browsers)

Every in-app notification is also pushed to each device the person switched on under Settings > This device
(`server/services/push.ts`). Nothing to configure on hosted companies: the signing key pair is made once and
kept sealed in the control database (`platform_settings`). Self-hosted: set `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`). iPhone and iPad deliver notifications only to the
app added to the Home Screen. Only Google, Apple, Mozilla and Microsoft push hosts are ever called.
