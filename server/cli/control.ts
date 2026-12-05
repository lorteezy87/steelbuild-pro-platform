import mysql from "mysql2/promise";
import { isPlanKey, PLAN_KEYS } from "../../shared/plans";
import { accessFor, seatLimit } from "../billing/entitlements";
import {
  closeControlPool,
  controlPool,
  ensureControlSchema,
  getCompanyAccount,
  listServedCompanies,
  readCompanyConfig,
  updateCompanyBilling,
  readRequestStats,
} from "../control/store";
import { summarizeTraffic } from "../_core/requestStats";
import { controlKeySource } from "../control/crypto";
import { diskless, disklessProblems } from "../diskless";
import {
  compareDiskToStore,
  copyDiskToStore,
  fileStore,
  filesUnder,
  objectKey,
} from "../fileStore";
import { deleteCompany } from "../control/deleteCompany";
import { companyUsage } from "../control/usage";
import {
  FUNNEL_LABELS,
  companyFunnel,
  funnelRow,
  funnelTotals,
  signupCounts,
  type FunnelDates,
} from "../control/funnel";
import {
  CONNECTION_RESERVE,
  CONTROL_POOL_CONNECTIONS,
  connectionCapacity,
  tenantPoolConnections,
} from "../control/capacity";
import { billingCheck } from "../billing/billingCheck";
import { planCatalog, planPrices } from "../billing/plans";
import {
  automaticTaxEnabled,
  listTaxRegistrations,
  retrieveCustomer,
  retrievePrice,
  retrieveTaxSettings,
} from "../billing/stripe";
import { LIST_PRICES } from "../platform/landing";
import { dropCompanyDatabase } from "../provisioning";
import { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { findOrphans } from "../integrity/orphans";
import { runRestoreDrill } from "../migration/restoreDrill";
import { importBackup, isImportPlan } from "../migration/importBackup";
import { restoreControl } from "../migration/restoreControl";
import { signupSettings, sweepSignups } from "../platform/signup";
import { listBackups, s3Client } from "../services/offsiteBackup";
import {
  backupTargets,
  runSharedBackups,
  sharedBackupConfig,
} from "../services/sharedBackup";

/**
 * Operator tool for the control database (built to dist/control.js). The running server picks up
 * any change here on its next registry refresh (30 seconds by default); no restart is needed.
 *
 *   node dist/control.js list
 *   node dist/control.js show <company>
 *   node dist/control.js plan <company> <plan> [seats]     set a plan by hand (for example enterprise)
 *   node dist/control.js suspend <company>                  block everything except billing
 *   node dist/control.js activate <company>
 *   node dist/control.js sweep                              close out unfinished signups now
 *   node dist/control.js backup [company|control]            back up now (everything when no name is given)
 *   node dist/control.js backups [company|control]           newest backup and count for each
 *   node dist/control.js import-backup <company> --admin-email <address> [--admin-from <company>]
 *        [--name <display name>] [--plan <plan>] [--latest | --key <object key> | --file <path>] [--replace]
 *        move a self-hosted site in from its own off-site backup (see docs/MOVE_SELF_HOSTED.md)
 *   node dist/control.js restore-control <schema> [--keep] [--key <object key> | --file <path>]
 *        rebuild the registry from its newest backup into <schema> on the same MySQL server and prove it;
 *        without --keep it is a drill and <schema> is dropped afterwards (see docs/SHARED_BACKUP.md)
 *   node dist/control.js secrets                            where each secret and the files come from (never the values)
 *   node dist/control.js files [company]                    where each company's files are: disk and bucket counts
 *   node dist/control.js files-to-bucket [company]          copy files from disk into object storage (safe to rerun)
 *   node dist/control.js disk-check                         what still lives only on this server's disk (read-only)
 *   node dist/control.js orphans [company]                  rows pointing at rows that no longer exist (read-only)
 *   node dist/control.js billing-check                      Stripe mode, each price against Stripe and the front page, stored customers (read-only)
 *   node dist/control.js billing-unlink <company>           forget a company's Stripe customer and subscription (plan and status stay as they are)
 *   node dist/control.js capacity [replicas]                database connections at worst case against MySQL's limit (read-only)
 *   node dist/control.js funnel [days]                      signup to paying, company by company: the step each one has reached and where it stopped (read-only)
 *   node dist/control.js usage [company]                    people, jobs and weekly activity from each company's records (read-only)
 *   node dist/control.js restore-drill <company> --admin-email <address> [--keep] [--rto-minutes N] [--rpo-hours N]
 *        timed restore of the newest backup into a separate suspended copy, checked, then removed
 *   node dist/control.js delete-company <company> [--confirm <company>]
 *        permanently remove a suspended company's files, database and hostnames; reports only without --confirm
 *
 * It prints plan and status only. It never prints a database URL or any secret.
 */
const usage = `Usage: node dist/control.js list | show <company> | plan <company> <${PLAN_KEYS.join("|")}> [seats] | suspend <company> | activate <company> | sweep | backup [company] | backups [company] | secrets | files [company] | files-to-bucket [company] | disk-check | orphans [company] | traffic [hours] | usage [company] | funnel [days] | capacity [replicas] | billing-check | billing-unlink <company> | delete-company <company> [--confirm <company>] | import-backup <company> --admin-email <address> [options] | restore-drill <company> --admin-email <address> [--keep] | restore-control <schema> [--keep] [--key <key> | --file <path>]`;

/** What deleting a company needs: shared by delete-company and the restore drill's cleanup. */
function deletionDeps(provisioningUrl: string | undefined) {
  const store = fileStore();
  return {
    company: async (companyId: string) => {
      const account = await getCompanyAccount(companyId);
      const config = account ? await readCompanyConfig(companyId) : null;
      if (!account || !config) return null;
      return {
        id: account.id,
        name: account.name,
        status: account.status,
        subscriptionStatus: account.subscriptionStatus,
        stripeSubscriptionId: account.stripeSubscriptionId,
        databaseUrl: config.config.databaseUrl,
        hosts: config.hosts,
      };
    },
    listFiles: store ? (companyId: string) => store.list(companyId) : null,
    deleteFiles: async (companyId: string, keys: string[]) => {
      if (!store) return;
      await store.client.send(
        new DeleteObjectsCommand({
          Bucket: store.bucket,
          Delete: {
            Objects: keys.map(key => ({ Key: objectKey(companyId, key) })),
            Quiet: true,
          },
        })
      );
    },
    markDeleted: (companyId: string) =>
      updateCompanyBilling(companyId, { status: "deleted" }),
    dropDatabase: (name: string) => dropCompanyDatabase(provisioningUrl!, name),
    removeHosts: async (companyId: string) => {
      await controlPool().query(
        "DELETE FROM company_hosts WHERE companyId = ?",
        [companyId]
      );
    },
  };
}

/** Rows in one company's database that point at a row that does not exist. */
async function orphanRowsIn(databaseUrl: string) {
  const connection = await mysql.createConnection({
    uri: databaseUrl,
    connectTimeout: 10_000,
  });
  try {
    const report = await findOrphans(connection);
    return report.findings.reduce((n, f) => n + f.orphans, 0);
  } finally {
    await connection.end().catch(() => undefined);
  }
}

async function main(args: string[]) {
  const [command, id, ...rest] = args;
  await ensureControlSchema();
  const company = async () => {
    const account = id ? await getCompanyAccount(id) : null;
    if (!account) throw new Error(`Unknown company: ${id ?? "(none given)"}`);
    return account;
  };
  const show = async () => {
    const a = await company();
    console.log(
      JSON.stringify(
        {
          id: a.id,
          name: a.name,
          status: a.status,
          plan: a.plan,
          access: accessFor(a),
          seatLimit: seatLimit(a),
          subscriptionStatus: a.subscriptionStatus,
          trialEndsAt: a.trialEndsAt,
          currentPeriodEnd: a.currentPeriodEnd,
          cancelAtPeriodEnd: a.cancelAtPeriodEnd,
          hasStripeCustomer: !!a.stripeCustomerId,
        },
        null,
        2
      )
    );
  };
  switch (command) {
    case "list": {
      const [rows] = await controlPool().query(
        "SELECT id, name, status, plan, seats, subscriptionStatus, trialEndsAt, createdAt FROM companies ORDER BY createdAt"
      );
      console.table(rows);
      return;
    }
    case "show":
      return show();
    case "plan": {
      const [plan, seats] = rest;
      if (!isPlanKey(plan)) throw new Error(usage);
      const count = seats === undefined ? undefined : Number(seats);
      if (count !== undefined && (!Number.isInteger(count) || count < 1))
        throw new Error("Seats must be a whole number of 1 or more");
      await company();
      await updateCompanyBilling(id, {
        plan,
        ...(count === undefined ? {} : { seats: count }),
        // A plan set by hand is not tied to a card; mark it active so it is not treated as lapsed.
        ...(plan === "internal" || plan === "trial"
          ? {}
          : { subscriptionStatus: "active" }),
      });
      return show();
    }
    case "suspend":
    case "activate":
      await company();
      await updateCompanyBilling(id, {
        status: command === "suspend" ? "suspended" : "active",
      });
      return show();
    case "sweep": {
      const settings = signupSettings();
      if (!settings.ok) throw new Error(`Signup is closed: ${settings.reason}`);
      console.log(
        `${await sweepSignups(settings.settings)} unfinished signup(s) closed out`
      );
      return;
    }
    case "backup": {
      const config = sharedBackupConfig();
      if (!config)
        throw new Error(
          "Off-site backup is not configured (BACKUP_S3_* and BACKUP_ENCRYPTION_KEY)"
        );
      const results = await runSharedBackups(config, { force: true, only: id });
      if (!results.length)
        throw new Error(`Nothing to back up named: ${id ?? "(all)"}`);
      for (const r of results)
        console.log(
          r.error ? `${r.id}: FAILED: ${r.error}` : `${r.id}: ${r.uploaded}`
        );
      if (results.some(r => r.error)) process.exitCode = 1;
      return;
    }
    case "backups": {
      const config = sharedBackupConfig();
      if (!config) throw new Error("Off-site backup is not configured");
      const rows: Record<string, unknown>[] = [];
      for (const target of await backupTargets()) {
        if (id && target.id !== id) continue;
        const found = await listBackups(
          s3Client(config),
          config.bucket,
          target.prefix
        );
        rows.push({
          id: target.id,
          archives: found.length,
          newest: found[0]?.LastModified?.toISOString() ?? "none",
          newestMB: found[0]?.Size
            ? Number((found[0].Size / 1_048_576).toFixed(1))
            : 0,
        });
      }
      console.table(rows);
      return;
    }
    case "secrets": {
      // Sources only. Nothing here reads or prints a secret.
      console.table([
        {
          secret: "key that opens company settings",
          source:
            controlKeySource() === "configuration"
              ? "CONTROL_SECRET_KEY"
              : "file on this server's disk",
          readyForSecondProcess: controlKeySource() === "configuration",
        },
        {
          secret: "each company's session secret",
          source: "control database (sealed)",
          readyForSecondProcess: true,
        },
        {
          secret: "uploaded files",
          source: fileStore() ? "bucket" : "this server's disk",
          readyForSecondProcess: !!fileStore(),
        },
        {
          secret: "backup archives",
          source: diskless()
            ? "built in a temporary folder"
            : "built on this server's disk",
          readyForSecondProcess: diskless(),
        },
        {
          secret: "disk copies of files",
          source: diskless()
            ? "not used (DISKLESS)"
            : "read when the bucket has no copy",
          readyForSecondProcess: diskless(),
        },
      ]);
      const problems = diskless() ? disklessProblems() : [];
      for (const problem of problems)
        console.log(`DISKLESS problem: ${problem}`);
      if (problems.length) process.exitCode = 1;
      return;
    }
    case "disk-check": {
      // Read-only. Proves, before a disk volume is removed, that nothing lives only on it.
      const store = fileStore();
      if (!store)
        throw new Error(
          "Object storage is not configured, so every uploaded file lives only on this disk"
        );
      const rows: Record<string, unknown>[] = [];
      let onlyOnDisk = 0;
      for (const c of await listServedCompanies()) {
        const r = await compareDiskToStore(store, c.id, c.storageRoot);
        onlyOnDisk += r.missing.length + r.differs.length;
        rows.push({
          id: c.id,
          onDisk: r.onDisk,
          inBucket: r.inBucket,
          missingFromBucket: r.missing.length,
          sizeDiffers: r.differs.length,
        });
        for (const key of r.missing.slice(0, 20))
          console.log(`  ${c.id}: only on disk: ${key}`);
        for (const key of r.differs.slice(0, 20))
          console.log(`  ${c.id}: size differs: ${key}`);
      }
      console.table(rows);
      // Everything else in the data folder, by name and size only (contents are never read).
      const dataDir = process.env.LOCAL_DATA_DIR || "/data";
      const served = new Set((await listServedCompanies()).map(c => c.id));
      const other = (await filesUnder(dataDir)).filter(f => {
        const [top, companyId] = f.key.split("/");
        return !(top === "companies" && served.has(companyId));
      });
      const keyOnDisk = other.some(f => f.key === "private/control.key");
      console.log(
        other.length
          ? `Other files in ${dataDir} (${other.length}):`
          : `No other files in ${dataDir}.`
      );
      for (const f of other.slice(0, 40))
        console.log(`  ${f.key} (${f.size} bytes)`);
      if (other.length > 40) console.log(`  … and ${other.length - 40} more`);
      const keyBlocks = keyOnDisk && controlKeySource() !== "configuration";
      if (keyBlocks)
        console.log(
          "The key that opens company settings is ONLY in private/control.key. Move it to CONTROL_SECRET_KEY first."
        );
      const safe = onlyOnDisk === 0 && !keyBlocks;
      console.log(
        safe
          ? "RESULT: every uploaded file is in the bucket and the key is in configuration. Check the list of other files above before removing the disk."
          : "RESULT: NOT safe to remove the disk yet."
      );
      if (!safe) process.exitCode = 1;
      return;
    }
    case "files":
    case "files-to-bucket": {
      const store = fileStore();
      if (!store)
        throw new Error(
          "Object storage is not configured (FILES_S3_ENDPOINT, FILES_S3_BUCKET, FILES_S3_ACCESS_KEY_ID, FILES_S3_SECRET_ACCESS_KEY)"
        );
      const companies = (await listServedCompanies()).filter(
        c => !id || c.id === id
      );
      if (!companies.length)
        throw new Error(`Unknown company: ${id ?? "(none)"}`);
      const rows: Record<string, unknown>[] = [];
      for (const c of companies) {
        if (command === "files-to-bucket") {
          console.log(`${c.id}: copying…`);
          const r = await copyDiskToStore(store, c.id, c.storageRoot, line =>
            console.log(line)
          );
          rows.push({
            id: c.id,
            copied: r.copied,
            copiedMB: Number((r.bytes / 1_048_576).toFixed(1)),
            alreadyThere: r.present,
            conflicts: r.conflicts.length,
            skipped: r.skipped.length,
          });
          for (const key of r.conflicts)
            console.log(`  size differs, left alone: ${key}`);
          for (const key of r.skipped) console.log(`  skipped: ${key}`);
          if (r.conflicts.length) process.exitCode = 1;
        } else {
          // Read-only: a dry run of the copy is exactly the comparison wanted here.
          const inBucket = await store.list(c.id);
          rows.push({
            id: c.id,
            inBucket: inBucket.length,
            bucketMB: Number(
              (inBucket.reduce((n, o) => n + o.size, 0) / 1_048_576).toFixed(1)
            ),
          });
        }
      }
      console.table(rows);
      return;
    }
    case "delete-company": {
      // Permanent. Without --confirm <company> it only reports what would be removed.
      const i = rest.indexOf("--confirm");
      const confirm = i >= 0 ? (rest[i + 1] ?? "") : undefined;
      if (!id) throw new Error(usage);
      const provisioningUrl = process.env.PROVISIONING_DATABASE_URL?.trim();
      if (confirm !== undefined && !provisioningUrl)
        throw new Error(
          "PROVISIONING_DATABASE_URL is not set here, so the database could not be dropped. Nothing was changed."
        );
      const report = await deleteCompany(id, confirm, {
        ...deletionDeps(provisioningUrl),
        log: line => console.log(line),
      });
      // The report never includes the database URL: only the schema name.
      console.log(JSON.stringify(report, null, 2));
      if (report.blockers.length) process.exitCode = 1;
      else if (!report.deleted)
        console.log(
          `Nothing was changed. To delete permanently: node dist/control.js delete-company ${id} --confirm ${id}`
        );
      return;
    }
    case "traffic": {
      // Read-only. Requests, failures and response times per company, from every app process.
      const hours = id === undefined ? 24 : Number(id);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 35)
        throw new Error("Hours must be a number from 1 to 840 (35 days)");
      const rows = await readRequestStats(Date.now() - hours * 3_600_000);
      console.log(
        `Last ${hours} hour${hours === 1 ? "" : "s"}. errors = 5xx, refused = 4xx. Times are band upper edges in ms.`
      );
      if (!rows.length) {
        console.log(
          "No requests recorded in that time. Counts are saved about once a minute."
        );
        return;
      }
      console.table(summarizeTraffic(rows));
      return;
    }
    case "billing-check": {
      // Read-only. Run before and after switching Stripe from test to live.
      const [rows] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT id, plan, subscriptionStatus, stripeCustomerId FROM companies WHERE status <> 'deleted' ORDER BY id"
      );
      const catalog = planCatalog();
      const result = await billingCheck({
        key: process.env.STRIPE_SECRET_KEY,
        webhookSecretSet: !!process.env.STRIPE_WEBHOOK_SECRET?.trim(),
        configured: planPrices(),
        listed: LIST_PRICES,
        purchasable: PLAN_KEYS.filter(key => catalog[key].purchasable),
        companies: rows.map(r => ({
          id: String(r.id),
          plan: String(r.plan),
          subscriptionStatus: String(r.subscriptionStatus),
          stripeCustomerId: r.stripeCustomerId ?? null,
        })),
        automaticTax: automaticTaxEnabled(),
        tax: async () => {
          const [settings, registrations] = await Promise.all([
            retrieveTaxSettings(),
            listTaxRegistrations(),
          ]);
          return {
            status: settings.status,
            missing: settings.status_details?.pending?.missing_fields ?? [],
            registered: registrations.data.map(r =>
              r.country_options?.us?.state
                ? `${r.country}-${r.country_options.us.state}`
                : r.country
            ),
          };
        },
        price: retrievePrice,
        customer: retrieveCustomer,
      });
      const mark = { ok: "ok     ", problem: "PROBLEM", note: "note   " };
      for (const line of result.lines)
        console.log(`${mark[line.level]}  ${line.text}`);
      console.log(
        result.problems
          ? `RESULT: ${result.problems} problem${result.problems === 1 ? "" : "s"}. Billing is in ${result.mode} mode.`
          : `RESULT: no problems. Billing is in ${result.mode} mode.`
      );
      if (result.problems) process.exitCode = 1;
      return;
    }
    case "billing-unlink": {
      // For a company whose Stripe customer was made in the other mode (test before go-live).
      const before = await company();
      if (!before.stripeCustomerId && !before.stripeSubscriptionId) {
        console.log(
          `${id}: no Stripe customer or subscription is stored. Nothing changed.`
        );
        return;
      }
      await updateCompanyBilling(id, {
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
      });
      console.log(
        `${id}: Stripe customer and subscription forgotten. Plan (${before.plan}), seats and status (${before.subscriptionStatus}) are unchanged; set them with "plan" if needed. Nothing was changed in Stripe.`
      );
      return show();
    }
    case "capacity": {
      // Read-only. Run before adding companies, and weekly during the pilot.
      const replicas = Number(rest[0] ?? id ?? 2);
      if (!Number.isInteger(replicas) || replicas < 1)
        throw new Error("Replicas must be a whole number of 1 or more");
      const q = controlPool();
      const [[limit]] = await q.query<mysql.RowDataPacket[]>(
        "SELECT @@max_connections AS n"
      );
      const [status] = await q.query<mysql.RowDataPacket[]>(
        "SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Max_used_connections')"
      );
      const [[served]] = await q.query<mysql.RowDataPacket[]>(
        "SELECT COUNT(*) AS n FROM companies WHERE status <> 'deleted'"
      );
      const stat = Object.fromEntries(
        status.map(r => [String(r.Variable_name), Number(r.Value)])
      );
      const perCompany = tenantPoolConnections();
      const input = {
        companies: Number(served.n),
        replicas,
        perCompany,
        controlPerProcess: CONTROL_POOL_CONNECTIONS,
        reserve: CONNECTION_RESERVE,
        maxConnections: Number(limit.n),
      };
      const c = connectionCapacity(input);
      console.log(
        `MySQL max_connections ${input.maxConnections}; connected now ${stat.Threads_connected ?? "?"}; most ever at once ${stat.Max_used_connections ?? "?"}.`
      );
      console.log(
        `${input.companies} companies x ${perCompany} connections x ${replicas} processes, plus ${CONTROL_POOL_CONNECTIONS} control connections per process and ${CONNECTION_RESERVE} kept free: worst case ${c.worstCase} (${Math.round(c.load * 100)}% of the limit).`
      );
      console.log(
        `Companies that fit at this pool size: ${c.maxCompanies}. ` +
          (c.level === "ok"
            ? "OK."
            : c.level === "watch"
              ? "WATCH: above 70%. Before adding companies, raise max_connections or lower TENANT_POOL_CONNECTIONS."
              : "OVER: at worst case MySQL would refuse connections. Raise max_connections or lower TENANT_POOL_CONNECTIONS now.")
      );
      if (c.level === "over") process.exitCode = 1;
      return;
    }
    case "usage": {
      // Read-only. The evidence behind "weekly active use on real jobs", company by company.
      const companies = (await listServedCompanies()).filter(
        c => !id || c.id === id
      );
      if (!companies.length)
        throw new Error(`Unknown company: ${id ?? "(none)"}`);
      const today = new Date().toISOString().slice(0, 10);
      for (const c of companies) {
        const connection = await mysql.createConnection({
          uri: c.config.databaseUrl,
          connectTimeout: 10_000,
        });
        try {
          const u = await companyUsage(connection, today);
          console.log(
            `\n${c.id} (${c.name}): ${c.status}, plan ${c.plan}, subscription ${c.subscriptionStatus}`
          );
          console.log(
            `  People: ${u.people} switched on, ${u.signedInEver} have signed in, ${u.signedIn7} in the last 7 days, ${u.signedIn30} in the last 30.`
          );
          console.log(
            `  Active jobs: ${u.activeJobs}. First recorded action ${u.firstAction ?? "none"}, latest ${u.lastAction ?? "none"}.`
          );
          console.log(
            `  Full weeks in a row with an active person and a daily report, up to last week: ${u.weeksInARow}.`
          );
          console.table(
            u.weeks.map((w, i) => ({
              weekOf:
                w.weekStart + (i === u.weeks.length - 1 ? " (so far)" : ""),
              activePeople: w.activePeople,
              dailyReports: w.dailyReports,
              jobsReporting: w.jobsReporting,
              hoursEntered: w.hours,
            }))
          );
        } finally {
          await connection.end().catch(() => undefined);
        }
      }
      console.log(
        "Weeks run Monday to Sunday (UTC dates). Daily reports exclude drafts. Paying status and revenue come from Stripe, not from this report."
      );
      return;
    }
    case "funnel": {
      // Read-only. Where each company stopped between signing up and paying.
      const days = Number(id ?? 90);
      if (!Number.isInteger(days) || days < 1 || days > 3650)
        throw new Error("funnel [days]: days is a whole number from 1 to 3650");
      const today = new Date().toISOString().slice(0, 10);
      const [created] = await controlPool().query<mysql.RowDataPacket[]>(
        "SELECT id, createdAt FROM companies"
      );
      const createdOn = new Map(
        created.map(r => [
          String(r.id),
          new Date(r.createdAt).toISOString().slice(0, 10),
        ])
      );
      const signups = await signupCounts(controlPool(), days);
      console.log(
        `Signup attempts in the last ${days} days: ${
          Object.entries(signups)
            .map(([status, n]) => `${n} ${status.replace(/_/g, " ")}`)
            .join(", ") || "none"
        }.`
      );
      const lines: Record<string, unknown>[] = [];
      const forTotals: { dates: FunnelDates; paying: boolean }[] = [];
      // Internal companies are the operator's own and are left out of the funnel.
      for (const c of (await listServedCompanies()).filter(
        c => c.plan !== "internal"
      )) {
        const connection = await mysql.createConnection({
          uri: c.config.databaseUrl,
          connectTimeout: 10_000,
        });
        try {
          const f = await companyFunnel(connection, today);
          const row = funnelRow(
            {
              id: c.id,
              createdAt: createdOn.get(c.id) ?? today,
              plan: c.plan,
              subscriptionStatus: c.subscriptionStatus,
            },
            f.dates,
            today
          );
          forTotals.push({ dates: f.dates, paying: row.reached === "paying" });
          lines.push({
            company: row.company,
            signedUp: row.signedUp,
            plan: `${c.plan} / ${c.subscriptionStatus}`,
            reached: row.reached ? FUNNEL_LABELS[row.reached] : "Nothing yet",
            nextStep: row.stuckAt ? FUNNEL_LABELS[row.stuckAt] : "Done",
            daysToFirstReport: row.daysToFirstReport ?? "",
            daysSinceProgress: row.daysSinceProgress,
            officeIn7d: f.active7.office,
            fieldIn7d: f.active7.field,
          });
        } finally {
          await connection.end().catch(() => undefined);
        }
      }
      if (lines.length) console.table(lines);
      else console.log("No companies other than internal ones.");
      const totals = funnelTotals(forTotals);
      console.log(
        `Of ${forTotals.length} companies: ${Object.entries(totals)
          .map(
            ([step, n]) =>
              `${n} ${FUNNEL_LABELS[step as keyof typeof FUNNEL_LABELS].toLowerCase()}`
          )
          .join("; ")}.`
      );
      console.log(
        'Each step is the date of the first record that proves it. "Signed in" dates are the date the person\'s account was created. The example job is not counted as a job. Internal companies are left out.'
      );
      return;
    }
    case "orphans": {
      // Read-only. The step before foreign keys: a key cannot be added while its link has orphans.
      const companies = (await listServedCompanies()).filter(
        c => !id || c.id === id
      );
      if (!companies.length)
        throw new Error(`Unknown company: ${id ?? "(none)"}`);
      let total = 0;
      for (const c of companies) {
        const connection = await mysql.createConnection({
          uri: c.config.databaseUrl,
          connectTimeout: 10_000,
        });
        try {
          const report = await findOrphans(connection);
          const rows = report.findings.reduce((n, f) => n + f.orphans, 0);
          total += rows;
          console.log(
            `${c.id}: ${report.checked} links checked, ${report.findings.length} with orphans (${rows} rows)${report.skipped.length ? `, ${report.skipped.length} not in this database` : ""}`
          );
          if (report.findings.length)
            console.table(
              report.findings.map(f => ({
                link: f.link,
                pointsAt: f.parent,
                orphanRows: f.orphans,
                missingIds: f.missing.join(", "),
                linkRequired: f.required,
              }))
            );
        } finally {
          await connection.end().catch(() => undefined);
        }
      }
      console.log(
        total
          ? `RESULT: ${total} orphan rows. Foreign keys for those links cannot be added until they are cleaned up.`
          : "RESULT: no orphan rows. Every checked link is ready for a foreign key."
      );
      if (total) process.exitCode = 1;
      return;
    }
    case "restore-drill": {
      // Timed restore of the newest backup into a separate, suspended copy that is then removed.
      // Never touches the live company. See docs/RESTORE_RUNBOOK.md.
      const opt = (name: string) => {
        const i = rest.indexOf(`--${name}`);
        return i >= 0 ? rest[i + 1] : undefined;
      };
      const adminEmail = opt("admin-email");
      if (!id || !adminEmail) throw new Error(usage);
      await company();
      const keep = rest.includes("--keep");
      const provisioningUrl = process.env.PROVISIONING_DATABASE_URL?.trim();
      if (!keep && !provisioningUrl)
        throw new Error(
          "PROVISIONING_DATABASE_URL is not set here, so the drill copy could not be removed afterwards. Set it, or pass --keep and remove the copy later. Nothing was changed."
        );
      const number = (name: string) => {
        const v = opt(name);
        if (v === undefined) return undefined;
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0)
          throw new Error(`--${name} must be a positive number`);
        return n;
      };
      const deps = deletionDeps(provisioningUrl);
      const report = await runRestoreDrill(
        id,
        {
          keep,
          targets: {
            rtoMinutes: number("rto-minutes"),
            rpoHours: number("rpo-hours"),
          },
        },
        {
          restore: copyId =>
            importBackup({
              companyId: copyId,
              name: `Restore drill of ${id}`,
              plan: "internal",
              adminEmail,
              source: { latestOf: id },
              log: line => console.log(line),
            }),
          suspend: copyId =>
            updateCompanyBilling(copyId, { status: "suspended" }),
          orphanRows: async copyId => {
            const config = await readCompanyConfig(copyId);
            if (!config)
              throw new Error(`Drill copy ${copyId} is not registered`);
            return orphanRowsIn(config.config.databaseUrl);
          },
          remove: copyId =>
            deleteCompany(copyId, copyId, {
              ...deps,
              log: line => console.log(line),
            }),
          expectBucket: !!fileStore(),
          log: line => console.log(line),
        }
      );
      console.log(JSON.stringify(report, null, 2));
      console.log(
        report.passed
          ? `PASSED: ${id} restored in ${report.recoveryTime.minutes} min from a backup ${report.recoveryPoint.hoursOld} h old.`
          : `FAILED: ${report.problems.length} problem(s), listed above.`
      );
      if (!report.passed) process.exitCode = 1;
      return;
    }
    case "import-backup": {
      const opt = (name: string) => {
        const i = rest.indexOf(`--${name}`);
        return i >= 0 ? rest[i + 1] : undefined;
      };
      const adminEmail = opt("admin-email");
      const plan = opt("plan");
      if (!id || !adminEmail || (plan !== undefined && !isImportPlan(plan)))
        throw new Error(usage);
      const file = opt("file");
      const key = opt("key");
      const latestOf = opt("from-company");
      const report = await importBackup({
        companyId: id,
        name: opt("name"),
        plan: isImportPlan(plan) ? plan : undefined,
        adminEmail,
        adminFrom: opt("admin-from"),
        replace: rest.includes("--replace"),
        source: file
          ? { file }
          : key
            ? { key }
            : latestOf
              ? { latestOf }
              : { latest: true },
        discardCurrentWork: rest.includes("--discard-current-work"),
        log: line => console.log(line),
      });
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    case "restore-control": {
      if (!id) throw new Error(usage);
      const opt = (name: string) => {
        const i = rest.indexOf(`--${name}`);
        return i >= 0 ? rest[i + 1] : undefined;
      };
      const file = opt("file");
      const key = opt("key");
      const report = await restoreControl({
        schema: id,
        keep: rest.includes("--keep"),
        source: file ? { file } : key ? { key } : { latest: true },
        log: line => console.log(line),
      });
      console.log(JSON.stringify(report, null, 2));
      if (report.companiesNotOpened.length) process.exitCode = 1;
      return;
    }
    default:
      throw new Error(usage);
  }
}

main(process.argv.slice(2))
  .catch(error => {
    console.error(error instanceof Error ? error.message : "failed");
    process.exitCode = 1;
  })
  .finally(() => closeControlPool());
