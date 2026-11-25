# Outbound email

SteelBuild Pro sends email over SMTP, so any provider with SMTP works (Resend, Postmark, Amazon SES, SendGrid, Mailgun, or a company mail server). Email is off until both settings exist.

| Setting     | Example                                                                                      | Secret |
| ----------- | -------------------------------------------------------------------------------------------- | ------ |
| `SMTP_URL`  | `smtps://USER:PASSWORD@smtp.provider.com:465` (or `smtp://...:587`, which requires STARTTLS) | Yes    |
| `MAIL_FROM` | `SteelBuild Pro <no-reply@your-domain.com>`                                                  | No     |

These are server-wide settings, not per company. The sender address must be on a domain you have verified with the provider (SPF and DKIM records), or messages will be rejected or land in spam.

## What is sent

**Invitation links (shared hosting).** When an administrator creates an invitation, the join link is emailed to the invited address. The same link is still shown once to the administrator, so nothing depends on delivery: if the provider refuses the message, the invitation still exists and the administrator can copy the link. Emailing the link grants nothing by itself. The invited person must still sign in, and an administrator must still approve the claim.

Password reset, email verification and two-factor codes are sent by the sign-in provider, not by this application. See `SIGN_IN_PROVIDER.md`.

## Not verified here

Tested against a stand-in transport, not a live provider. After configuring a real provider, create one invitation to an address you control and confirm it arrives and is not marked as spam.
