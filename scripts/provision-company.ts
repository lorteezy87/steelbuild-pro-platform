import { provisionCompany } from "../server/companyProvisioning";
const args = process.argv.slice(2);
if (
  args.length !== 3 ||
  !["--plan", "--apply"].includes(args[0]) ||
  args[1] !== "--manifest" ||
  !process.env.PROVISIONING_ADMIN_DATABASE_URL
) {
  console.error(
    "Usage: PROVISIONING_ADMIN_DATABASE_URL supplied privately; tsx scripts/provision-company.ts --plan|--apply --manifest ABSOLUTE_PRIVATE_FILE"
  );
  process.exitCode = 1;
} else {
  try {
    console.log(
      JSON.stringify(
        await provisionCompany(
          args[2],
          args[0] === "--apply",
          process.env.PROVISIONING_ADMIN_DATABASE_URL
        )
      )
    );
  } catch {
    // Driver errors can contain passwords, SQL, provider IDs and URLs. Never print them.
    const message =
      "Provisioning failed. Check private manifest, locks and journal; reconcile pending steps using docs/COMPANY_PROVISIONING.md. No registry was activated.";
    console.error(JSON.stringify({ status: "failed", message }));
    process.exitCode = 1;
  }
}
