import { spawnSync } from "node:child_process";
import {
  inParallel,
  PROTECT_AT_ONCE,
  protectBeforeMigration,
  protectDeps,
} from "../services/sharedPreMigrationBackup";
import { withControlLock } from "../control/lock";
import { closeControlPool, controlEnabled } from "../control/store";
import { assertDisklessReady } from "../diskless";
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
  // A company whose schema is about to change is backed up off site first; a failed backup stops here.
  // Every backup finishes before any schema is touched, a few companies at a time: one after another,
  // the wait before the new version can serve grows with every company added.
  const protect = await protectDeps();
  await inParallel(companies, PROTECT_AT_ONCE, company =>
    protectBeforeMigration(company, protect)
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

/**
 * With more than one app process, they all start at once on a deploy. Schema changes must be applied
 * by one of them; the others wait here and then find every schema already current.
 */
async function start() {
  assertDisklessReady();
  if (!controlEnabled()) return main();
  const attempt = await withControlLock("boot", main, { waitSeconds: 900 });
  if (!attempt.held)
    throw new Error(
      "Another process has been applying schema changes for 15 minutes; not starting"
    );
}

start()
  .then(() => closeControlPool())
  .catch(error => {
    // Messages here are written by this module and contain no credentials.
    console.error(
      `[bootstrap] ${error instanceof Error ? error.message : "failed"}`
    );
    process.exit(1);
  });
