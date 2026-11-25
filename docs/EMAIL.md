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

## What is sent

**Invitation links (shared hosting).** When an administrator creates an invitation, the join link is emailed to the invited address. The same link is still shown once to the administrator, so nothing depends on delivery: if the provider refuses the message, the invitation still exists and the administrator can copy the link. Emailing the link grants nothing by itself. The invited person must still sign in, and an administrator must still approve the claim.

Password reset, email verification and two-factor codes are sent by the sign-in provider, not by this application. See `SIGN_IN_PROVIDER.md`.

## Not verified here

Tested against a stand-in transport, not a live provider. After configuring a real provider, create one invitation to an address you control and confirm it arrives and is not marked as spam.
