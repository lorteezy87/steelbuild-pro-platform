import { loadTenantRegistry } from "../server/tenantRegistry";
import "dotenv/config";
import {
  configuredTenants,
  runWithTenant,
  sharedHosting,
} from "../server/tenancy";
import { retryFailedProjection } from "../server/services/dailyPostingRecovery";
import { closeTenantDatabases, db } from "../server/db";
import { dailyReportPostings } from "../drizzle/schema";
import { asc, isNotNull } from "drizzle-orm";
const args = process.argv.slice(2),
  opt = (key: string) => args[args.indexOf("--" + key) + 1];
try {
  if (!sharedHosting() || !args.includes("--tenant"))
    throw new Error("Shared company required");
  // With a control database the registry is loaded from it; with a registry file this is a no-op read.
  await loadTenantRegistry();
  const tenant = configuredTenants().find(t => t.id === opt("tenant"));
  if (!tenant) throw new Error("Company required");
  const result = await runWithTenant(tenant, async () => {
    if (args.includes("--list"))
      return (await db())
        .select({
          id: dailyReportPostings.id,
          attempts: dailyReportPostings.recomputeAttempts,
          failedAt: dailyReportPostings.recomputeFailedAt,
          error: dailyReportPostings.recomputeError,
        })
        .from(dailyReportPostings)
        .where(isNotNull(dailyReportPostings.recomputeFailedAt))
        .orderBy(asc(dailyReportPostings.id))
        .limit(100);
    if (!["posting", "operator", "reason"].every(k => args.includes("--" + k)))
      throw new Error("Missing arguments");
    return retryFailedProjection(
      Number(opt("posting")),
      opt("operator"),
      opt("reason")
    );
  });
  console.log(JSON.stringify(result));
} catch {
  console.error(
    "Projection operation failed. Use --tenant ID --list, or --tenant ID --posting ID --operator NAME --reason TEXT with the private shared registry configured."
  );
  process.exitCode = 1;
} finally {
  await closeTenantDatabases();
}
