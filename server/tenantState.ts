import { requireTenant, sharedHosting } from "./tenancy";

/** Process memory must use the same isolation boundary as database lookups. */
export function tenantStateKey(): string {
  return sharedHosting() ? `tenant:${requireTenant().id}` : "legacy";
}
