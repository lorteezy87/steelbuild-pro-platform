import { Link } from "wouter";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";

/** One line saying where billing stands: the plan and where to manage it, or that this server has none. */
export function BillingNote() {
  const { isAdmin } = useRefData();
  const access = trpc.billing.access.useQuery(undefined, {
    staleTime: 60_000,
    retry: false,
  });
  const a = access.data;
  if (!a || !a.managed)
    return (
      <p className="text-sm text-muted-foreground">
        Billing is not used on this server. No payment setup is required.
      </p>
    );
  return (
    <p className="text-sm text-muted-foreground">
      This company is on the {a.plan} plan.{" "}
      {isAdmin ? (
        <Link href="/admin/billing" className="font-medium underline">
          Billing &amp; plan
        </Link>
      ) : (
        "An administrator manages the plan and payment."
      )}
    </p>
  );
}
