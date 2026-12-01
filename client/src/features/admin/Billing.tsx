import { useEffect, useState } from "react";
import { CreditCard, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";

const STATUS: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment past due",
  canceled: "Cancelled",
  unpaid: "Unpaid",
  incomplete: "Payment not completed",
  incomplete_expired: "Payment not completed",
  paused: "Paused",
  none: "No subscription",
};
const DOCUMENTS: Record<string, string> = {
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  dpa: "Data Processing Agreement",
};
// The calendar day in the reader's own time zone: a renewal at 7:50 PM local must not show as tomorrow.
const day = (value: Date | string | null | undefined) => {
  if (!value) return "";
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return fmtDate(
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  );
};

export default function Billing() {
  const { isAdmin } = useRefData();
  const status = trpc.billing.status.useQuery(undefined, {
    enabled: isAdmin,
    refetchOnWindowFocus: true,
  });
  const [seats, setSeats] = useState<Record<string, number>>({});
  const [yearly, setYearly] = useState<Record<string, boolean>>({});
  const leave = (url: string) => {
    window.location.assign(url);
  };
  const checkout = trpc.billing.checkout.useMutation({
    onSuccess: r => leave(r.url),
    onError: e => toast.error(e.message),
  });
  const portal = trpc.billing.portal.useMutation({
    onSuccess: r => leave(r.url),
    onError: e => toast.error(e.message),
  });
  // Returning from the payment page: the confirmation reaches the server a moment later.
  const returned =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("checkout")
      : null;
  const refetch = status.refetch;
  useEffect(() => {
    if (returned !== "success") return;
    const timers = [2000, 6000, 15000].map(ms =>
      window.setTimeout(() => void refetch(), ms)
    );
    return () => timers.forEach(t => window.clearTimeout(t));
  }, [returned, refetch]);

  if (!isAdmin)
    return (
      <EmptyState
        title="Administrator access required"
        body="Only administrators can see or change billing."
      />
    );
  if (status.isLoading) return <Loading label="Loading billing…" />;
  if (status.error) return <ErrorState error={status.error} />;
  const s = status.data;
  if (!s || !s.managed)
    return (
      <EmptyState
        title="Billing is not used on this server"
        body="This installation is not on a subscription plan, so there is nothing to manage here."
      />
    );
  const busy = checkout.isPending || portal.isPending;
  const over = s.seats.limit !== null && s.seats.used >= s.seats.limit;
  return (
    <div className="space-y-5">
      {returned === "success" && (
        <p
          role="status"
          className="rounded-md border border-[var(--ks-line)] px-4 py-3 text-sm"
        >
          Payment received. The plan below updates within a minute.
        </p>
      )}
      {s.access !== "full" && (
        <p
          role="alert"
          className="rounded-md bg-[var(--ks-amber-soft)] px-4 py-3 text-sm text-[var(--ks-amber)]"
        >
          {s.access === "blocked"
            ? "This account is suspended. Contact support."
            : s.plan === "trial"
              ? "The trial has ended. Choose a plan to turn changes back on. Your data is intact and can still be read and exported."
              : "The subscription is not active, so changes are turned off. Your data is intact and can still be read and exported."}
        </p>
      )}
      <Panel title="Current plan" bodyClassName="space-y-4 p-5">
        <div className="flex items-start gap-3">
          <CreditCard className="mt-0.5 size-6 shrink-0 text-[var(--ks-accent-ink)]" />
          <dl className="grid flex-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="label-caps">Plan</dt>
              <dd className="mt-1 text-base font-semibold">{s.planLabel}</dd>
            </div>
            <div>
              <dt className="label-caps">Status</dt>
              <dd className="mt-1">
                {s.plan === "internal"
                  ? "Not billed"
                  : (STATUS[s.subscriptionStatus] ?? s.subscriptionStatus)}
                {s.plan === "trial" && s.trialEndsAt
                  ? ` · ends ${day(s.trialEndsAt)}`
                  : ""}
                {/* A date only while a subscription is running: an ended one neither renews nor ends. */}
                {s.plan !== "trial" &&
                s.plan !== "internal" &&
                s.currentPeriodEnd &&
                ["active", "trialing", "past_due"].includes(
                  s.subscriptionStatus
                )
                  ? s.cancelAtPeriodEnd
                    ? ` · ends ${day(s.currentPeriodEnd)}`
                    : ` · renews ${day(s.currentPeriodEnd)}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="label-caps">Office seats (billed)</dt>
              <dd className="mt-1">
                {s.seats.used} in use
                {s.seats.limit === null
                  ? " · no limit"
                  : ` of ${s.seats.limit}`}
                {over ? " · all seats used" : ""}
              </dd>
            </div>
            <div>
              <dt className="label-caps">Field sign-ins (no charge)</dt>
              <dd className="mt-1">
                {s.fieldSeats.used} in use
                {s.fieldSeats.limit === null
                  ? " · no limit"
                  : ` of ${s.fieldSeats.limit}`}
              </dd>
              <dd className="mt-1 text-sm text-muted-foreground">
                People with Team Member or Timesheet Only access.
                {s.fieldSeats.perSeat
                  ? ` ${s.fieldSeats.perSeat} for each office seat.`
                  : ""}
              </dd>
            </div>
            <div>
              <dt className="label-caps">Assistant allowance</dt>
              <dd className="mt-1">
                {s.assistantBudgetUsd > 0
                  ? `$${s.assistantBudgetUsd} per month for the company`
                  : "Not included"}
              </dd>
            </div>
          </dl>
        </div>
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {s.modules.map(m => (
            <li key={m.key} className="flex gap-2">
              <span aria-hidden="true">{m.included ? "✓" : "–"}</span>
              <span className={m.included ? "" : "text-[var(--ks-muted)]"}>
                {m.label}
                <span className="sr-only">
                  {m.included ? " (included)" : " (not included)"}
                </span>
              </span>
            </li>
          ))}
        </ul>
        {s.hasBillingAccount && (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              className="min-h-12"
              variant="outline"
              disabled={busy || !s.billingAvailable}
              onClick={() => portal.mutate()}
            >
              <ExternalLink className="size-4" />
              Manage billing
            </Button>
            <span className="text-xs text-[var(--ks-muted)]">
              Change plan or seats, update the card, download invoices or
              cancel. Opens the secure payment site.
            </span>
          </div>
        )}
      </Panel>
      {!s.hasSubscription && s.plan !== "internal" && (
        <Panel title="Choose a plan" bodyClassName="p-5">
          {!s.billingAvailable || !s.plans.length ? (
            <p className="text-sm text-[var(--ks-muted)]">
              Online payment is not set up yet. Contact support to subscribe.
            </p>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {s.plans.map(p => {
                const perSeat = p.seats === "subscription";
                const count = Math.max(
                  seats[p.key] ?? Math.max(s.seats.used, p.minSeats),
                  p.minSeats
                );
                const canYear = p.intervals.includes("year");
                const canMonth = p.intervals.includes("month");
                const interval =
                  canYear && (yearly[p.key] || !canMonth) ? "year" : "month";
                return (
                  <li
                    key={p.key}
                    className="flex flex-col gap-3 rounded-md border border-[var(--ks-line)] p-4"
                  >
                    <h3 className="ks-section-title">{p.label}</h3>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                      <li>
                        {perSeat
                          ? "Priced per office seat"
                          : p.seats === null
                            ? "Unlimited office seats"
                            : `${p.seats} office seat${p.seats === 1 ? "" : "s"}`}
                      </li>
                      {p.fieldSeats !== 0 && (
                        <li>
                          {p.fieldSeats === null
                            ? "Unlimited field sign-ins at no charge"
                            : p.fieldSeats === "per_seat"
                              ? `${s.fieldSeats.perSeat ?? 10} field sign-ins at no charge for each seat`
                              : `${p.fieldSeats} field sign-ins at no charge`}
                        </li>
                      )}
                      <li>Scheduling, daily reports, drawings, lift plans</li>
                      {p.modules.map(m => (
                        <li key={m}>{m}</li>
                      ))}
                    </ul>
                    {perSeat && (
                      <label className="text-sm">
                        <span className="label-caps">
                          Seats
                          {p.minSeats > 1 ? ` (minimum ${p.minSeats})` : ""}
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={p.minSeats}
                          max={500}
                          value={seats[p.key] ?? count}
                          onChange={e =>
                            setSeats(v => ({
                              ...v,
                              [p.key]: Math.min(
                                500,
                                Math.max(1, Math.round(+e.target.value || 1))
                              ),
                            }))
                          }
                          className="mt-1 block h-12 w-28 rounded-md border border-[var(--ks-line)] bg-transparent px-3"
                        />
                      </label>
                    )}
                    {canYear && canMonth && (
                      <fieldset className="text-sm">
                        <legend className="label-caps">Billing</legend>
                        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
                          {(["month", "year"] as const).map(option => (
                            <label
                              key={option}
                              className="flex min-h-10 items-center gap-2"
                            >
                              <input
                                type="radio"
                                name={`interval-${p.key}`}
                                checked={interval === option}
                                onChange={() =>
                                  setYearly(v => ({
                                    ...v,
                                    [p.key]: option === "year",
                                  }))
                                }
                              />
                              {option === "month" ? "Monthly" : "Yearly"}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    )}
                    <Button
                      className="mt-auto min-h-12"
                      disabled={busy}
                      onClick={() =>
                        checkout.mutate({
                          plan: p.key,
                          seats: perSeat ? count : undefined,
                          interval,
                        })
                      }
                    >
                      {checkout.isPending ? "Opening payment…" : "Continue"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-xs text-[var(--ks-muted)]">
            Prices and tax are shown on the payment page before you pay.
          </p>
        </Panel>
      )}
      {s.terms.length > 0 && (
        <Panel title="Accepted agreements" bodyClassName="p-5">
          <ul className="space-y-2 text-sm">
            {s.terms.map((t, i) => (
              <li key={i}>
                {DOCUMENTS[t.document] ?? t.document}, version {t.version}:
                accepted by {t.email} on {fmtDateTime(t.acceptedAt)}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
