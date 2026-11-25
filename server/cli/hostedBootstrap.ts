import { spawnSync } from "node:child_process";
import { closeControlPool } from "../control/store";
import { bootstrapSettings, ensureHostedCompany } from "../hostedBootstrap";

/**
 * Container entry step for shared hosting (see scripts/start-hosted.sh): make sure the configured
 * company exists, then apply the checked-in migrations to every company's own schema.
 * The database URL reaches the migration tool through the environment, never the command line.
 */
async function main() {
  const { created, companies } = await ensureHostedCompany(bootstrapSettings());
  console.log(
    `[bootstrap] ${companies.length} compan${companies.length === 1 ? "y" : "ies"} registered${created ? " (1 new)" : ""}`
  );
  for (const company of companies) {
    let done = false;
    for (let attempt = 1; attempt <= 24 && !done; attempt++) {
      const result = spawnSync(
        process.execPath,
        ["node_modules/drizzle-kit/bin.cjs", "migrate"],
        {
          stdio: "inherit",
          env: { ...process.env, DATABASE_URL: company.databaseUrl },
        }
      );
      done = result.status === 0;
      if (!done && attempt < 24) {
        console.log(
          `[bootstrap] migrations for "${company.id}" not applied yet; retrying in 5s (${attempt}/24)`
        );
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
    if (!done) throw new Error(`Migrations failed for company "${company.id}"`);
    console.log(`[bootstrap] schema is current for "${company.id}"`);
  }
}

main()
  .then(() => closeControlPool())
  .catch(error => {
    // Messages here are written by this module and contain no credentials.
    console.error(
      `[bootstrap] ${error instanceof Error ? error.message : "failed"}`
    );
    process.exit(1);
  });
