import { Link, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useRefData } from "@/lib/ref";

export function SetupWelcome() {
  const { isAdmin } = useRefData();
  const [path] = useLocation();
  const q = trpc.onboarding.status.useQuery(undefined, {
    enabled: isAdmin,
    staleTime: 30_000,
    retry: false,
  });
  if (
    !isAdmin ||
    !q.data ||
    q.data.checklist.project ||
    path === "/getting-started"
  )
    return null;
  return (
    <aside className="flex flex-wrap items-center justify-between gap-3 border-b bg-[var(--ks-paper)] px-6 py-3">
      <div>
        <p className="text-sm font-semibold">
          Welcome to your company workspace
        </p>
        <p className="text-sm text-muted-foreground">
          Confirm your company details, create a job and bring in your team.
        </p>
      </div>
      <Link href="/getting-started" className="text-sm font-medium underline">
        Start company setup
      </Link>
    </aside>
  );
}
