# Billing, plans and limits

Stripe takes the money. The control database records the result. The server enforces what each
plan allows, on every request, so no screen can bypass it.

Needs the control database (`CONTROL_PLANE.md`) and the platform host (`SELF_SERVE_SIGNUP.md`).

## Plans

Defined in `shared/plans.ts`. **The packaging below is a starting point, not a pricing decision.**
Prices are set in Stripe, not in code.

| Plan       | Sign-in seats   | Financials, SOV, pay apps | 3D model | Assistant | API and webhooks | Assistant allowance |
| ---------- | --------------- | ------------------------- | -------- | --------- | ---------------- | ------------------- |
| Trial      | 5               | Yes                       | Yes      | Yes       | Yes              | $5 / month          |
| Pro        | 1               | Yes                       | No       | Yes       | No               | $10 / month         |
| Team       | Quantity bought | Yes                       | Yes      | Yes       | No               | $50 / month         |
| Enterprise | Quantity bought | Yes                       | Yes      | Yes       | Yes              | $200 / month        |
| Internal   | No limit        | Yes                       | Yes      | Yes       | Yes              | $50 / month         |

Every plan includes scheduling, daily reports, drawings, deliveries, lift plans, time and expenses.

**Office seats and field sign-ins.** The "Sign-in seats" column counts office seats: administrators,
and anyone whose access type is Full or Logs Only. These are the seats that are billed. People whose
access type is Team Member or Timesheet Only are field sign-ins and are not billed: they turn in
daily reports, deliveries, progress and their own hours, and can never see money, approve or edit
the schedule (`ACCESS_TYPE_CAPS` in `shared/domain.ts`). Each office seat allows 10 field sign-ins
(`FIELD_SEATS_PER_SEAT`); the trial allows 10 in all; Internal has no limit. An administrator is
always an office seat, whatever the access type. A foreman who accepts an invitation joins as a
Team Member. Override per plan with `fieldSeats` in `PLAN_OVERRIDES` (a number, `"per_seat"` or
`null`). The rule is `seatKindOf` in `shared/plans.ts`.
Internal is for operator-owned companies and is never billed.

Change the packaging without a code change:

```
PLAN_OVERRIDES={"pro":{"seats":2,"modules":["assistant","financials"]},"team":{"assistantBudgetUsd":75}}
```

Team starts at 3 seats and Enterprise at 10 (`minSeats`). Checkout refuses fewer. The Stripe customer portal has its own quantity limits; set the same minimums there (Settings → Billing → Customer portal → Subscriptions → quantity limits), because a seat change made in the portal does not pass through this check.

Adjustable per plan: `label`, `seats`, `minSeats`, `fieldSeats` (a number, `"subscription"`, or `null` for no limit),
`modules` (`financials`, `model`, `assistant`, `integrations`), `assistantBudgetUsd`. A malformed
value stops the server at startup.

## Stripe setup (test mode first)

1. Stripe → Product catalog: create one recurring price per plan you sell. For Team and
   Enterprise use a per-unit price (the quantity is the seat count).
2. Stripe → Developers → API keys: create a **restricted key** with write access to Customers,
   Checkout Sessions, Customer portal, and read access to Subscriptions.
3. Stripe → Developers → Webhooks → Add endpoint:
   `https://PLATFORM_HOST/api/billing/stripe/webhook`, with these events:
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `customer.subscription.paused`, `customer.subscription.resumed`, `invoice.paid`,
   `invoice.payment_failed`.
4. Stripe → Settings → Billing → Customer portal: turn on plan switching (list the same prices),
   quantity changes, payment method updates, invoice history and cancellation.
5. Set on the server:

| Setting                                                                                 | Value                                                                                                                                                     |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`                                                                     | The restricted key (`rk_test_...` or `sk_test_...`)                                                                                                       |
| `STRIPE_WEBHOOK_SECRET`                                                                 | The endpoint's signing secret (`whsec_...`)                                                                                                               |
| `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM`, `STRIPE_PRICE_ENTERPRISE`                      | Monthly price IDs (`price_...`).                                                                                                                          |
| `STRIPE_AUTOMATIC_TAX`                                                                  | `true` to add sales tax at checkout through Stripe Tax. See Sales tax below. Off unless set.                                                              |
| `STRIPE_PRICE_PRO_ANNUAL`, `STRIPE_PRICE_TEAM_ANNUAL`, `STRIPE_PRICE_ENTERPRISE_ANNUAL` | Yearly price IDs. Optional. A plan is offered for an interval only when that price ID is set; with both set, the administrator chooses Monthly or Yearly. |

Never paste these values into chat or commit them. Enter them in Railway → Variables.

## Going live (test to live)

**Done 2026-11-30 (23:30 MST).** The server runs on a restricted live key, the live webhook
signing secret and the six live price IDs below. `billing-check` on the live server: no problems,
live mode, every price matches the front page. FM Steel and the rehearsal copy are `internal` with
their test-mode Stripe records unlinked. As of the switch, Stripe live mode had recorded no checkout
session, customer or subscription, so the webhook has not yet been seen to deliver a live event:
watch `billing_events` on the first real purchase.

Stripe Tax: head office set (Arizona), status active, no registration, `STRIPE_AUTOMATIC_TAX` not
set. No tax is calculated or collected until an Arizona registration is added in Stripe (once the
TPT licence is issued) and `STRIPE_AUTOMATIC_TAX=true` is set.

Live price IDs (not secrets):

| Setting                          | Live price ID                    | Charges     |
| -------------------------------- | -------------------------------- | ----------- |
| `STRIPE_PRICE_PRO`               | `price_1UgeDTMJTUhyBwSXFCeqLTDs` | $79 a month |
| `STRIPE_PRICE_PRO_ANNUAL`        | `price_1UgeDTMJTUhyBwSXuj2zkAlb` | $790 a year |
| `STRIPE_PRICE_TEAM`              | `price_1UgeE9MJTUhyBwSXUFJpO8zD` | $59 a month |
| `STRIPE_PRICE_TEAM_ANNUAL`       | `price_1UgeE9MJTUhyBwSXyG90YfDl` | $590 a year |
| `STRIPE_PRICE_ENTERPRISE`        | `price_1UgeEfMJTUhyBwSXhIuCujb3` | $89 a month |
| `STRIPE_PRICE_ENTERPRISE_ANNUAL` | `price_1UgeEeMJTUhyBwSXbWxgEEid` | $890 a year |

The switch, in order. All eight settings change in one Railway deploy: a live key with test price
IDs, or the reverse, breaks checkout.

1. Stripe (live mode) → Developers → API keys → create a **restricted key**: write on Customers,
   Checkout Sessions and Customer portal; read on Subscriptions and Prices. It starts `rk_live_`.
2. Stripe (live mode) → Developers → Webhooks → the endpoint
   `https://start.steelbuild-pro.com/api/billing/stripe/webhook` → reveal its signing secret.
3. Railway → web → Variables: replace `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` with those two,
   and the six `STRIPE_PRICE_*` with the table above. Deploy once.
4. `node dist/control.js billing-check`. It reports the key's mode, checks every price against
   Stripe and against the front page, and lists companies whose stored Stripe customer was made in
   test mode.
5. For each company it lists: `node dist/control.js billing-unlink <company>`. That forgets the test
   customer and subscription; the plan, seats and status stay as they are, by hand, until the
   company subscribes for real or is set to `internal`.
6. Stripe → Settings → Billing → Customer portal: set the quantity minimums (Team 3, Enterprise 10)
   and the Terms and Privacy links.
7. One real purchase on a card you own, then cancel and refund it: Billing shows the plan Active
   within a minute, and `billing_events` shows the events with no error.

### Sales tax

Off unless `STRIPE_AUTOMATIC_TAX=true`. With it on, checkout asks for the billing address, saves it
on the Stripe customer, and Stripe Tax adds tax for customers in the places Stripe is registered to
collect. Renewals and plan changes are taxed from the same address.

It needs, in Stripe (live mode), before the setting is turned on:

1. Tax → Settings: the head office address, preset product tax code "Software as a service (SaaS) -
   business use" (`txcd_10103001`), and prices exclusive of tax.
2. Tax → Registrations: one for each state where the seller holds a licence to collect, for example
   Arizona once the Arizona TPT licence is issued. Stripe records a registration; it does not
   register with the state.
3. The restricted key also needs read access to Tax for `billing-check` to verify it.

If the setting is on and Stripe Tax is not active, checkout fails; `billing-check` reports that as a
problem. The Terms of Service do not yet say that taxes are added to the listed price.

`billing-check` exits non-zero when anything is wrong, so it can be run after any change to the
Stripe settings.

## What administrators see

Administration → Billing & plan:

- current plan, status, renewal or end date, seats in use, modules, assistant allowance;
- **Choose a plan** (while there is no subscription): goes to Stripe Checkout;
- **Manage billing** (once there is a billing account): goes to the Stripe customer portal to
  change plan or seats, update the card, download invoices, or cancel;
- the agreements accepted at signup.

Checkout refuses to sell fewer seats than are already in use.

## What the server enforces

| State                                                              | Result                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active, trialing, or past due                                      | Full access to the plan. Past due keeps access while Stripe is still retrying the card.                                                                                                                                                     |
| Cancelled, unpaid, payment never completed, paused, or trial ended | **Read-only.** Everyone can still sign in, read and export. Every change is refused by the API, except billing and personal display settings. A banner says why.                                                                            |
| Suspended by the operator                                          | **Blocked.** Only billing and sign-out respond.                                                                                                                                                                                             |
| Module not on the plan                                             | That part of the API refuses reads and writes with "not included in the … plan". The REST API (`/api/v2`) counts as the `integrations` module.                                                                                              |
| All seats in use                                                   | Adding a person to that allowance (office or field), approving an invitation, re-activating someone, or moving someone from field to office is refused. Crew kept only for time and cost records (access type "Passive") do not use a seat. |

Known gap: a module that is not on the plan is refused by the server, but its menu entry is still
shown and opens to an error message. Hiding those entries is a client-only follow-up.

## Webhook behavior

- The signature is checked against the exact bytes received; events older than five minutes are
  refused.
- Each event ID is recorded once. A redelivery is acknowledged and does nothing.
- The event's contents are not trusted for state. The handler asks Stripe for the subscription as
  it is now and stores that, so late or out-of-order events cannot roll a company back.
- If applying an event fails, the server answers 500, records the error in `billing_events`, and
  Stripe delivers again later.
- A price ID with no matching `STRIPE_PRICE_<PLAN>` updates status and seats but leaves the plan
  as it was, and logs `billing_price_unmapped`.

Check recent events:

```sql
SELECT id, type, companyId, receivedAt, processedAt, error FROM billing_events ORDER BY receivedAt DESC LIMIT 20;
```

## Assistant metering

Assistant spend was already recorded in each company's own database. The monthly stop is now the
company's plan allowance instead of one server-wide `ASSISTANT_MONTHLY_BUDGET_USD`. On a server
without the control database, `ASSISTANT_MONTHLY_BUDGET_USD` applies as before.

The Anthropic API key is still one key for the whole server, so the Anthropic Console limit remains
the hard stop for total spend.

## Test checklist (Stripe test mode)

Use card `4242 4242 4242 4242` unless noted.

1. Sign up a company. Billing shows Trial with an end date.
2. Choose Team with 3 seats. After payment, Billing shows Team, Active, 3 seats.
3. Portal → change quantity to 5. Billing shows 5 seats within a minute.
4. Portal → switch to Pro. Billing shows Pro; the Financials API now refuses.
5. Portal → cancel immediately. Billing shows Cancelled; saving anything is refused; reading works.
6. Subscribe again with card `4000 0000 0000 0341` (attaches, then fails on charge). Status shows
   "Payment not completed" or "Payment past due".
7. Stripe → Webhooks → resend any delivered event. The response is `{"received":true,"duplicate":true}`.

Steps 2 to 7 are covered by automated tests against a stand-in for Stripe. They have not been run
against a real Stripe account yet.
