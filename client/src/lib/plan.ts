import type { ModuleKey } from "@shared/plans";
import { trpc } from "@/lib/trpc";

/**
 * Which paid modules this company's plan includes, for hiding entry points that would only open to
 * a "not on your plan" error. The server enforces the plan on every call; this is display only.
 * Everything is shown on servers without plans and while the answer is still loading.
 */
export function usePlanModules() {
  const access = trpc.billing.access.useQuery(undefined, {
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const data = access.data;
  return (module: ModuleKey) =>
    !data || !data.managed || data.modules.includes(module);
}
