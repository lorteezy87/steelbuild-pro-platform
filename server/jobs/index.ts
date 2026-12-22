import { sweepCalendars } from "../services/calendar/sync";
import { sweepProcore } from "../services/procore/sync";
import { purgeAssistantJobs } from "../services/assistant/chatJobs";
import { memoryMaintenance } from "../services/assistant/memory";
import { configuredTenants, runWithTenant, sharedHosting } from "../tenancy";
import { tenantStateKey } from "../tenantState";
import { drainDailyPostingRecomputes } from "../services/dailyPostingRecovery";
import { withDatabaseLock } from "../services/databaseLock";
import { ensureBootstrap } from "../bootstrap";
import { recomputeAll } from "../services/recompute";
import { orgToday } from "../services/calendars";
import { getSetting, setSetting } from "../bootstrap";
import { sweepSla } from "../services/wf";
import { retryDueDeliveries } from "../webhooks/dispatcher";
import { runReportSchedules } from "../services/reportSchedules";
import { runNotificationDigests } from "../services/digest";
import { runAgents } from "../services/agents";
import { startOffsiteBackups } from "../services/offsiteBackup";
import { startSharedBackups } from "../services/sharedBackup";
import { alertBackupFailure } from "../services/backupAlert";
import { isLocal } from "../local";
import { reportError } from "../_core/monitoring";
import { sweepAllowed } from "../billing/entitlements";
import { startBillingReconcile } from "../billing/reconcile";

const FIVE_MIN = 5 * 60_000;
let started = false;
const running = new Set<string>();

/**
 * In-process sweeps: workflow SLA expiry (every 5 min), webhook retries, and a
 * once-per-day reforecast of all jobs (records the daily snapshot).
 * Advisory locks reduce redundant work. Durable domain receipts/transactions
 * enforce correctness even if a lock connection is lost.
 */
export async function tick() {
  if (sharedHosting()) {
    const tenants = configuredTenants();
    let cursor = 0;
    // One slow company must not prevent the other companies' recovery work.
    // Bound dedicated worker connections rather than launching the whole fleet.
    await Promise.all(
      Array.from({ length: Math.min(4, tenants.length) }, async () => {
        while (cursor < tenants.length) {
          const tenant = tenants[cursor++];
          await runWithTenant(tenant, tickTenant);
        }
      })
    );
  } else await tickTenant();
}

async function tickTenant() {
  const key = tenantStateKey();
  if (running.has(key)) return;
  running.add(key);
  try {
    await withDatabaseLock("scheduled-sweeps", async signal => {
      await ensureBootstrap();
      signal.throwIfAborted();
      // Independent sweeps: one failing must not block the others.
      if (!sweepAllowed("upkeep")) return;
      for (const [name, step, needs] of [
        ["workflow SLA", sweepSla, "upkeep"],
        ["webhook retries", retryDueDeliveries, "integrations"],
        ["daily posting recovery", drainDailyPostingRecomputes, "upkeep"],
        ["report schedules", runReportSchedules, "outbound"],
        ["notification digests", runNotificationDigests, "outbound"],
        ["project agents", runAgents, "upkeep"],
        ["Procore refresh", sweepProcore, "integrations"],
        ["calendar refresh", sweepCalendars, "integrations"],
        ["assistant answers", purgeAssistantJobs, "upkeep"],
      ] as const) {
        signal.throwIfAborted();
        if (!sweepAllowed(needs)) continue;
        try {
          await step();
        } catch (e) {
          console.warn(
            `[jobs] ${name} failed:`,
            e instanceof Error ? e.message : e
          );
          reportError(e, { kind: "background", route: `jobs.${name}` });
        }
      }
      signal.throwIfAborted();
      const today = await orgToday();
      const last = await getSetting<string | null>(
        "last_daily_reforecast",
        null
      );
      signal.throwIfAborted();
      // The marker carries the forecast rule version, so a rule change re-forecasts every job once on deploy.
      const marker = `${today}|${FORECAST_RULE}`;
      if (last !== marker) {
        const n = await recomputeAll();
        signal.throwIfAborted();
        await setSetting("last_daily_reforecast", marker);
        // Assistant memory: expiry, review flags and due watch-item notifications. Never blocks the re-forecast marker.
        await memoryMaintenance(today).catch(e =>
          console.error("[jobs] assistant memory maintenance failed", e)
        );
        console.log(`[jobs] daily reforecast: ${n} jobs`);
      }
    });
  } catch (e) {
    console.warn("[jobs] sweep failed:", e instanceof Error ? e.message : e);
    reportError(e, { kind: "background", route: "jobs.sweep" });
  } finally {
    running.delete(key);
  }
}

/** Bump when stored forecast fields (projectedCost, health) change meaning. eac2: EAC = max(budget, actual, straight line ≥20%). */
// "+driver1": every job is rescheduled once after deploy so each task records what drives its start.
export const FORECAST_RULE = "eac2+driver1";

export function startJobs() {
  if (started || (!sharedHosting() && !process.env.DATABASE_URL)) return;
  started = true;
  setTimeout(tick, 15_000);
  setInterval(tick, FIVE_MIN).unref();
  // Single-company deployments (desktop or self-hosted) can opt into off-site backup.
  if (isLocal() && !sharedHosting())
    startOffsiteBackups({ onFailure: alertBackupFailure });
  // Shared hosting backs up every company and the registry when the same settings are present.
  if (sharedHosting()) {
    startSharedBackups();
    startBillingReconcile();
  }
}
