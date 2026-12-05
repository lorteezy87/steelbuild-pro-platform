import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const state = vi.hoisted(() => ({ d: null as any, visible: [1, 2] }));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    visibleProjects: async () => state.visible,
    requireJobModule: async (_ctx: unknown, projectId: number) => {
      if (!state.visible.includes(projectId))
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Missing privilege: project.view",
        });
      return {};
    },
  };
});
import { googleRouter } from "./calendarLink";
import { connectRouter } from "./connect";
import { setConnectFetch } from "../services/connect/oauth";
import { setGoogleFetch } from "../services/google/api";
import {
  removeJobCalendarForAll,
  sweepCalendars,
} from "../services/calendar/sync";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("Google Calendar against real MySQL", () => {
  const name = `keystone_google_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const keyDir = mkdtempSync(path.join(tmpdir(), "google-key-"));
  const ctx = (id: number) =>
    ({
      user: {
        id,
        name: `U${id}`,
        isActive: true,
        accessType: "full",
        role: "user",
      },
      req: {},
    }) as any;
  const connect = (id = 7) => connectRouter.createCaller(ctx(id));
  const google = (id = 7) => googleRouter.createCaller(ctx(id));

  // ---- Stand-in for Google: sign-in, who is signed in, revoke, and the calendar calls. ----
  const g = {
    calls: [] as string[],
    tokenBodies: [] as URLSearchParams[],
    revoked: [] as string[],
    calendars: new Map<string, { summary: string }>(),
    events: new Map<string, any>(),
    next: 1,
    fail: 0,
  };
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fakeSignIn: typeof fetch = async (input, init) => {
    expect(String(input)).toBe("https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String(init?.body));
    g.tokenBodies.push(body);
    return json({
      access_token: `access-${g.tokenBodies.length}`,
      // Google sends the lasting sign-in once, at the first exchange only.
      ...(body.get("grant_type") === "authorization_code"
        ? { refresh_token: "refresh-1" }
        : {}),
      expires_in: 3600,
    });
  };
  const fakeGoogle: typeof fetch = async (input, init) => {
    const at = new URL(String(input));
    const method = init?.method ?? "GET";
    if (at.href === "https://oauth2.googleapis.com/revoke") {
      g.revoked.push(new URLSearchParams(String(init?.body)).get("token")!);
      return json({});
    }
    expect((init?.headers as Record<string, string>).Authorization).toMatch(
      /^Bearer access-/
    );
    if (at.href === "https://openidconnect.googleapis.com/v1/userinfo")
      return json({ email: "nick@gmail.example" });
    expect(at.origin + at.pathname.slice(0, 12)).toBe(
      "https://www.googleapis.com/calendar/v3"
    );
    const p = decodeURIComponent(at.pathname.slice("/calendar/v3".length));
    g.calls.push(`${method} ${p}`);
    if (g.fail) return json({ error: {} }, g.fail);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (p === "/calendars" && method === "POST") {
      const id = `cal${g.next++}@group.calendar.google.com`;
      g.calendars.set(id, { summary: body.summary });
      return json({ id });
    }
    const calendar = p.match(/^\/calendars\/([^/]+)$/);
    if (calendar && method === "GET")
      return g.calendars.has(calendar[1])
        ? json({ id: calendar[1] })
        : json({ error: {} }, 404);
    const events = p.match(/^\/calendars\/([^/]+)\/events$/);
    if (events && method === "POST") {
      if (!g.calendars.has(events[1])) return json({ error: {} }, 404);
      const id = `ev${g.next++}`;
      g.events.set(id, { ...body, calendar: events[1] });
      return json({ id });
    }
    const one = p.match(/^\/calendars\/([^/]+)\/events\/([^/]+)$/);
    if (one && method === "PATCH") {
      const had = g.events.get(one[2]);
      if (!had || had.calendar !== one[1]) return json({ error: {} }, 404);
      g.events.set(one[2], { ...had, ...body });
      return json({ id: one[2] });
    }
    if (one && method === "DELETE") {
      // Google answers 410 for an entry that is already gone.
      return new Response(null, {
        status: g.events.delete(one[2]) ? 204 : 410,
      });
    }
    return json({ error: { message: `unexpected ${method} ${p}` } }, 500);
  };
  const signIn = async (id = 7) => {
    const { url: address } = await connect(id).begin({ provider: "google" });
    return connect(id).finish({
      provider: "google",
      code: "good-code-000",
      state: new URL(address).searchParams.get("state")!,
    });
  };

  beforeAll(async () => {
    process.env.CONTROL_SECRET_KEY = "k".repeat(48);
    process.env.CONTROL_KEY_FILE = path.join(keyDir, "key");
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    process.env.GOOGLE_REDIRECT_URI =
      "https://start.example.test/api/integrations/google/callback";
    delete process.env.MICROSOFT_CLIENT_ID;
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
    state.d = drizzle(pool);
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort())
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    setConnectFetch(fakeSignIn);
    setGoogleFetch(fakeGoogle);
  }, 60_000);
  afterAll(async () => {
    setConnectFetch(null);
    setGoogleFetch(null);
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
    rmSync(keyDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    state.visible = [1, 2];
    Object.assign(g, {
      calls: [],
      tokenBodies: [],
      revoked: [],
      next: 1,
      fail: 0,
    });
    g.calendars.clear();
    g.events.clear();
    for (const table of [
      "oauth_connections",
      "oauth_states",
      "calendar_subscriptions",
      "calendar_events",
      "deliveries",
      "tasks",
      "projects",
      "users",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'25-014','Madison School','active'),(2,1,'26-006','CAMI','active')"
    );
    await pool.query(
      "INSERT INTO users(id,openId,name,email,role,isActive) VALUES(7,'o7','Nick','nick@example.invalid','user',1)"
    );
    await pool.query(
      "INSERT INTO deliveries(id,projectId,loadNumber,promisedDate,status) VALUES(11,1,'001','2026-12-09','scheduled'),(12,1,'002','2026-12-11','scheduled')"
    );
  });

  it("asks only for a calendar of its own, and for a lasting sign-in", async () => {
    const { url: address } = await connect().begin({ provider: "google" });
    const at = new URL(address);
    expect(at.origin + at.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    expect(at.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/calendar.app.created"
    );
    expect(at.searchParams.get("access_type")).toBe("offline");
    expect(at.searchParams.get("prompt")).toBe("consent select_account");
    expect(at.searchParams.get("code_challenge_method")).toBe("S256");
    const done = await connect().finish({
      provider: "google",
      code: "good-code-000",
      state: at.searchParams.get("state")!,
    });
    expect(done).toEqual({
      account: "nick@gmail.example",
      label: "Google Calendar",
    });
    const [[row]] = (await pool.query(
      "SELECT * FROM oauth_connections"
    )) as any;
    expect(row.provider).toBe("google");
    expect(row.sealedTokens).not.toContain("refresh-1");
    const mine = (await connect().status()).find(s => s.key === "google");
    expect(mine).toMatchObject({ available: true, connected: true });
    // Microsoft has no settings on this server, so it is not offered.
    expect(
      (await connect().status()).find(s => s.key === "microsoft")?.available
    ).toBe(false);
  });

  it("makes one calendar, remembers it, and keeps the job's entries in step", async () => {
    await signIn();
    const first = await google().calendarSet({ projectId: 1, on: true });
    expect(first).toMatchObject({ on: true, added: 2, changed: 0, removed: 0 });
    expect([...g.calendars.values()]).toEqual([{ summary: "SteelBuild Pro" }]);
    const [calendarId] = [...g.calendars.keys()];
    expect([...g.events.values()]).toEqual([
      expect.objectContaining({
        summary: "25-014: Load 001 delivery",
        start: { date: "2026-12-09" },
        end: { date: "2026-12-10" },
        transparency: "transparent",
        reminders: { useDefault: false },
        calendar: calendarId,
      }),
      expect.objectContaining({ start: { date: "2026-12-11" } }),
    ]);
    expect([...g.events.values()].every(e => !e.attendees)).toBe(true);
    const [[row]] = (await pool.query(
      "SELECT externalCalendarId FROM oauth_connections"
    )) as any;
    expect(row.externalCalendarId).toBe(calendarId);

    // Nothing changed: nothing is written, and no second calendar is made.
    g.calls = [];
    expect(await google().calendarSync({ projectId: 1 })).toMatchObject({
      added: 0,
      changed: 0,
      removed: 0,
    });
    expect(g.calls).toEqual([`GET /calendars/${calendarId}`]);

    // A date moves, a load is received.
    await pool.query(
      "UPDATE deliveries SET promisedDate='2026-12-15' WHERE id=11"
    );
    await pool.query("UPDATE deliveries SET status='received' WHERE id=12");
    expect(await google().calendarSync({ projectId: 1 })).toMatchObject({
      added: 0,
      changed: 1,
      removed: 1,
    });
    expect([...g.events.values()].map(e => e.start.date)).toEqual([
      "2026-12-15",
    ]);
    expect(g.calendars.size).toBe(1);
  });

  it("puts back an entry, or the whole calendar, that the person deleted", async () => {
    await signIn();
    await google().calendarSet({ projectId: 1, on: true });
    const [calendarId] = [...g.calendars.keys()];
    g.events.delete([...g.events.keys()][0]);
    await pool.query(
      "UPDATE deliveries SET promisedDate='2026-12-16' WHERE id=11"
    );
    expect(await google().calendarSync({ projectId: 1 })).toMatchObject({
      added: 1,
      changed: 0,
    });
    expect(g.events.size).toBe(2);

    g.calendars.delete(calendarId);
    g.events.clear();
    await pool.query("UPDATE deliveries SET description='Level 2'");
    expect(await google().calendarSync({ projectId: 1 })).toMatchObject({
      added: 2,
    });
    expect(g.calendars.size).toBe(1);
    expect([...g.calendars.keys()][0]).not.toBe(calendarId);
    expect([...g.events.values()].every(e => g.calendars.has(e.calendar))).toBe(
      true
    );
  });

  it("takes entries down when a job is switched off, deleted or out of reach", async () => {
    await signIn();
    await google().calendarSet({ projectId: 1, on: true });
    await google().calendarSet({ projectId: 1, on: false });
    expect(g.events.size).toBe(0);

    await google().calendarSet({ projectId: 1, on: true });
    await removeJobCalendarForAll(1);
    expect(g.events.size).toBe(0);

    await google().calendarSet({ projectId: 1, on: true });
    await pool.query(
      "UPDATE calendar_subscriptions SET lastSyncAt = NOW() - INTERVAL 1 DAY"
    );
    state.visible = [2];
    await sweepCalendars();
    expect(g.events.size).toBe(0);
    const [[left]] = (await pool.query(
      "SELECT (SELECT COUNT(*) FROM calendar_events) e, (SELECT COUNT(*) FROM calendar_subscriptions) s"
    )) as any;
    expect(left).toEqual({ e: 0, s: 0 });
    // The calendar itself is the person's to keep or delete; nothing outside it was touched.
    expect(g.calls.every(c => c.includes("/calendars"))).toBe(true);
  });

  it("disconnecting removes the entries, ends the sign-in at Google and destroys the stored copy", async () => {
    await signIn();
    await google().calendarSet({ projectId: 1, on: true });
    expect(await connect().disconnect({ provider: "google" })).toEqual({
      calendarsRemoved: 1,
    });
    expect(g.events.size).toBe(0);
    expect(g.revoked).toEqual(["refresh-1"]);
    const [[left]] = (await pool.query(
      "SELECT (SELECT COUNT(*) FROM oauth_connections) c, (SELECT COUNT(*) FROM calendar_events) e"
    )) as any;
    expect(left).toEqual({ c: 0, e: 0 });
    await expect(
      google().calendarSet({ projectId: 1, on: true })
    ).rejects.toThrow(/not connected/);
  });

  it("says plainly when Google refuses, and records it on the job", async () => {
    await signIn();
    g.fail = 403;
    await expect(
      google().calendarSet({ projectId: 1, on: true })
    ).rejects.toThrow(/administrator may need to approve/);
    const jobs = (await google().calendar()).jobs;
    expect(jobs.find(j => j.id === 1)).toMatchObject({
      on: true,
      lastSyncError: expect.stringMatching(/administrator/),
    });
  });
});
