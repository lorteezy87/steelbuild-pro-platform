// Built to dist/pre-migration-backup.js; run by scripts/start-hosted.sh before `drizzle-kit migrate`.
import { runPreMigrationBackup } from "../services/preMigrationBackup";

runPreMigrationBackup().then(
  code => process.exit(code),
  error => {
    console.error(
      "[migrate] pre-migration check failed:",
      error instanceof Error ? error.message : error
    );
    process.exit(1);
  }
);
