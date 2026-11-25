import { Link } from "wouter";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";

/**
 * Tells everyone why changes are turned off when a trial has ended or a subscription has lapsed,
 * and warns administrators in the last days of a trial. Renders nothing on servers without plans.
 */
export function PlanBanner() {
  const { isAdmin } = useRefData();
  const access = trpc.billing.access.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const a = access.data;
  if (!a || !a.managed) return null;
  const daysLeft = a.trialEndsAt
    ? Math.ceil((new Date(a.trialEndsAt).getTime() - Date.now()) / 86_400_000)
    : null;
  let message: string | null = null;
  if (a.access === "read_only")
    message =
      daysLeft !== null
        ? "The trial has ended, so changes are turned off. Everything can still be read and exported."
        : "The subscription is not active, so changes are turned off. Everything can still be read and exported.";
  else if (a.access === "full" && isAdmin && daysLeft !== null && daysLeft <= 5)
    message =
      daysLeft <= 1
        ? "The trial ends today."
        : `The trial ends in ${daysLeft} days.`;
  if (!message) return null;
  return (
    <div
      role={a.access === "read_only" ? "alert" : "status"}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-[var(--ks-amber-soft)] px-4 py-2 text-sm text-[var(--ks-amber)]"
    >
      <span>{message}</span>
      {isAdmin ? (
        <Link href="/admin/billing" className="font-semibold underline">
          Billing &amp; plan
        </Link>
      ) : (
        a.access === "read_only" && (
          <span>Ask an administrator to restore access.</span>
        )
      )}
    </div>
  );
}
