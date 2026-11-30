import { databaseNameFor } from "../provisioning";

/**
 * Permanent removal of one company: its files in the bucket, its database and database account, and
 * its hostnames. The company's row stays in the control database, marked deleted, with its billing
 * history and terms acceptances, so there is a record that the company existed and when it went.
 *
 * Guard rails, all checked before anything is touched:
 *  - the company must already be suspended, so nobody is working in it;
 *  - it must have no live subscription (cancel that first, or the customer keeps being charged);
 *  - the caller must repeat the company ID as confirmation.
 * Without the confirmation this only reports what would be removed.
 *
 * Off-site backup archives are not touched here; they age out under the backup retention rule.
 */
export type DeletionCompany = {
  id: string;
  name: string;
  status: string;
  subscriptionStatus: string;
  stripeSubscriptionId: string | null;
  databaseUrl: string;
  hosts: string[];
};

export type DeletionDeps = {
  company: (id: string) => Promise<DeletionCompany | null>;
  /** Null when object storage is not configured. */
  listFiles: ((id: string) => Promise<{ key: string; size: number }[]>) | null;
  deleteFiles: (id: string, keys: string[]) => Promise<void>;
  markDeleted: (id: string) => Promise<void>;
  dropDatabase: (name: string) => Promise<void>;
  removeHosts: (id: string) => Promise<void>;
  log?: (line: string) => void;
};

export type DeletionReport = {
  id: string;
  name: string;
  hosts: string[];
  database: string | null;
  files: number;
  fileMB: number;
  /** Reasons the company may not be deleted now. Empty when it may. */
  blockers: string[];
  /** Things the operator still has to deal with by hand. */
  leftInPlace: string[];
  deleted: boolean;
};

const LIVE = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "incomplete",
]);

function schemaName(databaseUrl: string) {
  try {
    return decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

export async function deleteCompany(
  id: string,
  confirm: string | undefined,
  deps: DeletionDeps
): Promise<DeletionReport> {
  const log = deps.log ?? (() => {});
  const company = await deps.company(id);
  if (!company) throw new Error(`Unknown company: ${id}`);

  const blockers: string[] = [];
  const leftInPlace: string[] = [];
  if (company.status === "deleted") blockers.push("It is already deleted.");
  else if (company.status !== "suspended")
    blockers.push(
      `Status is "${company.status}". Suspend it first: node dist/control.js suspend ${id}`
    );
  if (company.stripeSubscriptionId && LIVE.has(company.subscriptionStatus))
    blockers.push(
      `It has a live subscription (${company.subscriptionStatus}). Cancel the subscription first.`
    );

  // Only a schema this service named for this company is dropped. Anything else is left and reported.
  const schema = schemaName(company.databaseUrl);
  const database = schema === databaseNameFor(id) ? schema : null;
  if (!database)
    leftInPlace.push(
      "The database does not carry this company's standard name, so it is not dropped. Remove it by hand."
    );
  if (!deps.listFiles)
    leftInPlace.push(
      "Object storage is not configured here, so files were not checked or removed."
    );
  leftInPlace.push(
    "Off-site backup archives stay until backup retention removes them."
  );

  const files = deps.listFiles ? await deps.listFiles(id) : [];
  const report: DeletionReport = {
    id,
    name: company.name,
    hosts: company.hosts,
    database,
    files: files.length,
    fileMB: Number(
      (files.reduce((n, f) => n + f.size, 0) / 1_048_576).toFixed(1)
    ),
    blockers,
    leftInPlace,
    deleted: false,
  };
  if (blockers.length || confirm === undefined) return report;
  if (confirm !== id)
    throw new Error(
      `Confirmation does not match. To delete, pass --confirm ${id}`
    );

  // Order matters: stop serving first, then data. A run that stops part-way can be repeated only by
  // hand, so each step says what it did.
  await deps.markDeleted(id);
  log(`${id}: marked deleted; it is no longer served.`);
  for (let i = 0; i < files.length; i += 500) {
    await deps.deleteFiles(
      id,
      files.slice(i, i + 500).map(f => f.key)
    );
    log(
      `${id}: removed ${Math.min(i + 500, files.length)}/${files.length} files`
    );
  }
  if (deps.listFiles) {
    const left = await deps.listFiles(id);
    if (left.length)
      throw new Error(
        `${left.length} file(s) are still in the bucket after deletion; the database was not dropped. Check storage and remove them by hand.`
      );
  }
  if (database) {
    await deps.dropDatabase(database);
    log(`${id}: database and its account dropped.`);
  }
  await deps.removeHosts(id);
  log(`${id}: hostnames released (${company.hosts.join(", ") || "none"}).`);
  return { ...report, deleted: true };
}
