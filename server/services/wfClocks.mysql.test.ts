import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";

const state = vi.hoisted(() => ({ d: null as any }));
vi.mock("../db", () => ({ db: async () => state.d }));
// Notifications, follows and the activity feed are not what is under test here.
vi.mock("./events", () => ({
  emit: async () => {},
  follow: async () => {},
  logActivity: async () => {},
  notify: async () => {},
  notifyFollowers: async () => {},
}));
import { installApp } from "../bootstrap";
import { APP_PRESETS } from "../bootstrap/presets";
import {
  createItem,
  getApp,
  recomputeAfterRuleChange,
  refreshItem,
  SLA_RULES_VERSION,
  startOfDayInTz,
} from "./wf";

const url = process.env.POSTING_TEST_MYSQL;
const HOUR = 3_600_000;
const TZ = "America/Phoenix";
const ctx = { user: { id: 1, name: "Pat Manager" } };
const dayOffset = (days: number) =>
  new Date(Date.now() + days * 24 * HOUR).toISOString().slice(0, 10);

(url ? describe : describe.skip)("log clocks on real MySQL", () => {
  const name = `keystone_logclocks_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const row = async (id: number) =>
    (
      (await pool.query(
        "SELECT slaDueAt, slaStatus, stateEnteredAt FROM wf_items WHERE id = ?",
        [id]
      )) as any
    )[0][0];

  beforeAll(async () => {
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({
      uri: uri.toString(),
      connectionLimit: 4,
      timezone: "Z",
    });
    state.d = drizzle(pool);
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort()) {
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    }
    await pool.query(
      "INSERT INTO users(id, openId, name, role) VALUES (1, 'u1', 'Pat Manager', 'admin')"
    );
    await pool.query(
      "INSERT INTO projects(id, workspaceId, code, name, noticeHours) VALUES (1, 1, '26-101', 'Harbor', 72)"
    );
    for (const key of ["delay", "rfi"])
      await installApp(state.d, APP_PRESETS.find(p => p.key === key)!, 0);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });

  it("a delay notice logged two days late gets the window that started on the event day", async () => {
    const eventDay = dayOffset(-2);
    const delay = await getApp("delay");
    const { id } = await createItem(ctx, {
      appId: delay.id,
      projectId: 1,
      title: "Crane standby: anchor bolts out of tolerance at C4",
      customFields: { event_date: eventDay, cause: "ab_tolerance" },
      canFinancial: true,
    });
    const r = await row(id);
    const start = startOfDayInTz(eventDay, TZ).getTime();
    expect(new Date(r.slaDueAt).toISOString()).toBe(
      new Date(start + 72 * HOUR).toISOString()
    );
    // Created just now, it is still far more than 54 h (75%) into a window that began on the event day
    // whenever this runs; under the old rule it would have been "ok" with 72 h to go.
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThan(40 * HOUR);
    expect(r.slaStatus).toBe(elapsed >= 54 * HOUR ? "at_risk" : "ok");
  });

  it("a notice whose event was long ago is past its window the moment it is logged", async () => {
    const delay = await getApp("delay");
    const { id } = await createItem(ctx, {
      appId: delay.id,
      projectId: 1,
      title: "Access not ready at level 3",
      customFields: { event_date: dayOffset(-5), cause: "access_not_ready" },
      canFinancial: true,
    });
    expect((await row(id)).slaStatus).toBe("delayed");
  });

  it("an RFI submitted with no required response date runs a 7-day clock", async () => {
    const rfi = await getApp("rfi");
    const { id } = await createItem(ctx, {
      appId: rfi.id,
      projectId: 1,
      title: "Beam B12 connection at grid D/4",
      customFields: { reference: "S-301 detail 4", question: "Which plate?" },
      canFinancial: true,
    });
    expect((await row(id)).slaDueAt).toBeNull(); // Draft has no clock.
    await pool.query(
      "UPDATE wf_items SET stateId = (SELECT id FROM wf_states WHERE appId = ? AND name = 'Submitted') WHERE id = ?",
      [rfi.id, id]
    );
    await refreshItem(id);
    const r = await row(id);
    expect(new Date(r.slaDueAt).getTime()).toBe(
      new Date(r.stateEnteredAt).getTime() + 7 * 24 * HOUR
    );
    expect(r.slaStatus).toBe("ok");
  });

  it("after the rule change each open item is worked out once again, then never again", async () => {
    // A notice stored under the old rule: its clock ran from when it was entered.
    const delay = await getApp("delay");
    const { id } = await createItem(ctx, {
      appId: delay.id,
      projectId: 1,
      title: "Late steel delivery, crew standing by",
      customFields: { event_date: dayOffset(-4), cause: "late_delivery" },
      canFinancial: true,
    });
    await pool.query(
      "UPDATE wf_items SET slaDueAt = DATE_ADD(NOW(), INTERVAL 3 DAY), slaStatus = 'ok' WHERE id = ?",
      [id]
    );
    await pool.query("DELETE FROM settings WHERE `key` = 'sla_rules_version'");

    expect(await recomputeAfterRuleChange()).toBeGreaterThanOrEqual(1);
    expect((await row(id)).slaStatus).toBe("delayed"); // 4 days ago + 72 h is past.
    const [[setting]] = (await pool.query(
      "SELECT value FROM settings WHERE `key` = 'sla_rules_version'"
    )) as any;
    expect(Number(setting.value)).toBe(SLA_RULES_VERSION);

    await pool.query(
      "UPDATE wf_items SET slaStatus = 'ok' WHERE id = ?",
      [id]
    );
    expect(await recomputeAfterRuleChange()).toBe(0);
    expect((await row(id)).slaStatus).toBe("ok"); // Untouched the second time.
  });
});
