/**
 * The address to send a person back to for a company. A company can answer on several hostnames
 * (its own subdomain, a Railway default domain kept for operators, a custom domain). Prefer the
 * one under TENANT_BASE_DOMAIN, where the sign-in cookie lives; otherwise the first registered.
 */
export function primaryHost(
  hosts: readonly string[],
  baseDomain = process.env.TENANT_BASE_DOMAIN?.trim().toLowerCase()
) {
  if (baseDomain) {
    const own = hosts.find(h => h.toLowerCase().endsWith(`.${baseDomain}`));
    if (own) return own;
  }
  const first = hosts[0];
  if (!first) throw new Error("Company has no hostname");
  return first;
}
