import { isPlanKey, PLAN_KEYS } from "../../shared/plans";
import { accessFor, seatLimit } from "../billing/entitlements";
import {
  closeControlPool,
  controlPool,
  ensureControlSchema,
  getCompanyAccount,
  updateCompanyBilling,
} from "../control/store";
import { importBackup, isImportPlan } from "../migration/importBackup";
import { signupSettings, sweepSignups } from "../platform/signup";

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
 *   node dist/control.js import-backup <company> --admin-email <address> [--admin-from <company>]
 *        [--name <display name>] [--plan <plan>] [--latest | --key <object key> | --file <path>] [--replace]
 *        move a self-hosted site in from its own off-site backup (see docs/MOVE_SELF_HOSTED.md)
 *
 * It prints plan and status only. It never prints a database URL or any secret.
 */
const usage = `Usage: node dist/control.js list | show <company> | plan <company> <${PLAN_KEYS.join("|")}> [seats] | suspend <company> | activate <company> | sweep | import-backup <company> --admin-email <address> [options]`;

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
      const report = await importBackup({
        companyId: id,
        name: opt("name"),
        plan: isImportPlan(plan) ? plan : undefined,
        adminEmail,
        adminFrom: opt("admin-from"),
        replace: rest.includes("--replace"),
        source: file ? { file } : key ? { key } : { latest: true },
        log: line => console.log(line),
      });
      console.log(JSON.stringify(report, null, 2));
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
