import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { readFileSync, readdirSync } from "node:fs";

const state = vi.hoisted(() => ({ d: null as any }));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => ({
  ...(await importOriginal<typeof import("../security/guard")>()),
  requireJobModule: async () => ({}),
}));
import { setProcoreFetch } from "../services/procore/client";
import { procoreRouter } from "./procore";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("Procore link against real MySQL", () => {
  const name = `keystone_procore_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const calls: { method: string; url: string; auth: string | null }[] = [];
  let rfis: unknown[] = [];
  let submittalsStatus = 200;
  const as = (id: number, accessType = "full") =>
    procoreRouter.createCaller({
      user: {
        id,
        name: `U${id}`,
        isActive: true,
        accessType,
        role: "user",
      },
    } as any);
  const nick = as(7),
    other = as(8);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  beforeAll(async () => {
    Object.assign(process.env, {
      PROCORE_CLIENT_ID: "client",
      PROCORE_CLIENT_SECRET: "s3cret-value",
      PROCORE_BASE_URL: "https://sandbox.procore.com",
      PROCORE_REDIRECT_URI:
        "https://steelbuild-pro.com/api/integrations/procore/callback",
      // A key from configuration: the test must not depend on a writable data directory.
      CONTROL_SECRET_KEY: "test-only-control-key-0123456789abcdef",
    });
    delete process.env.SHARED_HOSTING;
    setProcoreFetch(async (input, init) => {
      const u = new URL(String(input));
      const headers = new Headers(init?.headers);
      calls.push({
        method: init?.method ?? "GET",
        url: u.pathname,
        auth: headers.get("Authorization"),
      });
      if (u.pathname === "/oauth/token") {
        const body = JSON.parse(String(init?.body));
        if (
          body.grant_type === "authorization_code" &&
          body.code !== "good-code-1"
        )
          return json({ error: "invalid_grant" }, 400);
        return json({
          access_token: "at-1",
          refresh_token: "rt-1",
          expires_in: 5400,
        });
      }
      if (u.pathname === "/oauth/revoke") return json({});
      if (u.pathname === "/rest/v1.0/me")
        return json({ login: "nick@example.com" });
      if (u.pathname === "/rest/v1.0/companies")
        return json([{ id: 100, name: "GC Co" }]);
      if (u.pathname === "/rest/v1.0/projects")
        return json([{ id: 555, name: "CAMI" }]);
      if (u.pathname.endsWith("/rfis")) return json(rfis);
      if (u.pathname.endsWith("/submittals"))
        return submittalsStatus === 200
          ? json([
              {
                id: 5,
                title: "Anchor rods",
                status: { name: "Open" },
                private: false,
              },
            ])
          : json({}, submittalsStatus);
      if (u.pathname.endsWith("/drawing_revisions"))
        return json([
          { id: 77, number: "S-301", title: "Framing plan", current: true },
        ]);
      return json({}, 404);
    });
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
    // The jobs these tests link; the database refuses Procore rows for a job that is not there.
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'26-006','CAMI','active'),(2,1,'26-004','Lonestar','active')"
    );
  }, 60_000);
  afterAll(async () => {
    setProcoreFetch(null);
    delete process.env.CONTROL_SECRET_KEY;
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });

  const stateOf = (authorize: string) =>
    new URL(authorize).searchParams.get("state")!;

  it("connects only the person who started the sign-in, and only once", async () => {
    const begun = stateOf((await nick.begin()).url);
    await expect(
      other.finish({ code: "good-code-1", state: begun })
    ).rejects.toThrow(/expired/);
    await expect(
      nick.finish({ code: "wrong-code-1", state: begun })
    ).rejects.toThrow(/expired or was already used/);
    // The failed attempt used the state up.
    await expect(
      nick.finish({ code: "good-code-1", state: begun })
    ).rejects.toThrow(/expired/);
    const again = stateOf((await nick.begin()).url);
    expect(await nick.finish({ code: "good-code-1", state: again })).toEqual({
      login: "nick@example.com",
    });
    expect(await nick.status()).toMatchObject({
      connected: true,
      sandbox: true,
    });
    expect((await other.status()).connected).toBe(false);
  });

  it("stores tokens sealed, never in the clear", async () => {
    const [rows] = await pool.query(
      "SELECT sealedTokens FROM procore_connections"
    );
    const sealed = (rows as { sealedTokens: string }[])[0].sealedTokens;
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("at-1");
    expect(sealed).not.toContain("rt-1");
  });

  it("links a job to a project the person can see, and copies its records", async () => {
    rfis = [
      {
        id: 91,
        number: "12",
        subject: "Embed elevation",
        status: "open",
        due_date: "2026-12-10",
        private: false,
      },
      {
        id: 92,
        number: "13",
        subject: "Stair stringer",
        status: "closed",
        private: false,
      },
      // Private to the people Procore names on it: never copied.
      { id: 93, number: "14", subject: "Owner pricing", private: true },
      // No flag: Procore did not say it is shared, so it stays out too.
      { id: 94, number: "15", subject: "Unflagged" },
    ];
    await expect(
      nick.link({ projectId: 1, companyId: 100, procoreProjectId: 999 })
    ).rejects.toThrow(/cannot see/);
    const result = await nick.link({
      projectId: 1,
      companyId: 100,
      procoreProjectId: 555,
    });
    expect(result).toEqual({
      counts: { rfi: 2, submittal: 1, drawing: 1 },
      problems: [],
    });
    const job = await other.job({ projectId: 1 });
    expect(job.link).toMatchObject({ procoreProjectName: "CAMI", mine: false });
    expect(
      job.records.map(r => `${r.kind}:${r.number ?? r.title}`).sort()
    ).toEqual(["drawing:S-301", "rfi:12", "rfi:13", "submittal:Anchor rods"]);
    expect(job.records.find(r => r.number === "12")?.url).toBe(
      "https://sandbox.procore.com/555/project/rfi/show/91"
    );

    // A field sign-in on the same job does not see the copied records, and cannot refresh or unlink.
    const foreman = as(9, "team_member");
    await expect(foreman.job({ projectId: 1 })).rejects.toThrow(/office staff/);
    await expect(foreman.sync({ projectId: 1 })).rejects.toThrow(
      /office staff/
    );
    await expect(foreman.unlink({ projectId: 1 })).rejects.toThrow(
      /office staff/
    );
  });

  it("refreshes: removes what left Procore, keeps a kind it could not read, and waits between refreshes", async () => {
    await expect(nick.sync({ projectId: 1 })).rejects.toThrow(
      /less than a minute/
    );
    await pool.query("UPDATE procore_links SET lastSyncAt = ?", [
      new Date(Date.now() - 3_600_000),
    ]);
    rfis = [
      {
        id: 92,
        number: "13",
        subject: "Stair stringer",
        status: "closed",
        private: false,
      },
    ];
    submittalsStatus = 403;
    const result = await nick.sync({ projectId: 1 });
    expect(result.counts).toEqual({ rfi: 1, drawing: 1 });
    expect(result.problems.join()).toMatch(/submittal: .*does not have access/);
    const job = await nick.job({ projectId: 1 });
    expect(
      job.records.filter(r => r.kind === "rfi").map(r => r.number)
    ).toEqual(["13"]);
    expect(job.records.filter(r => r.kind === "submittal")).toHaveLength(1);
    expect(job.link?.lastSyncError).toMatch(/submittal/);

    // An item made private later is removed even when the list was too long to read in full.
    await pool.query("UPDATE procore_links SET lastSyncAt = ?", [
      new Date(Date.now() - 3_600_000),
    ]);
    rfis = [
      { id: 92, number: "13", subject: "Stair stringer", private: true },
      ...Array.from({ length: 99 }, (_, i) => ({
        id: 2000 + i,
        number: String(500 + i),
        subject: `Filler ${i}`,
        private: false,
      })),
    ];
    const partial = await nick.sync({ projectId: 1 });
    expect(partial.problems.join()).toMatch(/rfi: only the first/);
    const after = await nick.job({ projectId: 1 });
    const numbers = after.records
      .filter(r => r.kind === "rfi")
      .map(r => r.number);
    expect(numbers).not.toContain("13");
    expect(numbers).toHaveLength(99);
  });

  it("never writes to Procore: every data call is a GET", () => {
    const data = calls.filter(c => c.url.startsWith("/rest/"));
    expect(data.length).toBeGreaterThan(5);
    expect(data.every(c => c.method === "GET")).toBe(true);
    expect(data.every(c => c.auth === "Bearer at-1")).toBe(true);
  });

  it("imports an exported log on a job without a live link, and replaces it on the next import", async () => {
    const row = (number: string, title: string) => ({
      number,
      title,
      status: "Open",
      dueDate: "2026-12-10",
      ballInCourt: "  Jane   Architect ",
      revision: null,
      private: false,
    });
    // The linked job reads from Procore itself.
    await expect(
      nick.importLog({ projectId: 1, kind: "rfi", records: [row("1", "A")] })
    ).rejects.toThrow(/Unlink it/);
    expect(
      await nick.importLog({
        projectId: 2,
        kind: "rfi",
        records: [
          row("1", "A"),
          row("2", "B"),
          // Left out in the browser; dropped here if one ever arrives marked or unmarked.
          { ...row("9", "Owner pricing"), private: true },
          { ...row("10", "Unmarked"), private: undefined },
        ],
      })
    ).toEqual({ imported: 2 });
    await expect(
      nick.importLog({
        projectId: 2,
        kind: "submittal",
        records: [{ ...row("8", "P"), private: true }],
      })
    ).rejects.toThrow(/none are copied/);
    await nick.importLog({
      projectId: 2,
      kind: "submittal",
      records: [row("7", "S")],
    });
    await nick.importLog({
      projectId: 2,
      kind: "rfi",
      records: [row("3", "C")],
    });
    const job = await nick.job({ projectId: 2 });
    expect(job.link).toBeNull();
    expect(job.records.map(r => `${r.kind}:${r.number}`).sort()).toEqual([
      "rfi:3",
      "submittal:7",
    ]);
    expect(job.records[0]).toMatchObject({
      ballInCourt: "Jane Architect",
      url: null,
    });
    expect(job.imported?.rfi).toBeInstanceOf(Date);
    await nick.clearImport({ projectId: 2, kind: "rfi" });
    expect((await nick.job({ projectId: 2 })).records.map(r => r.kind)).toEqual(
      ["submittal"]
    );
    await nick.clearImport({ projectId: 2, kind: "submittal" });
  });

  it("disconnect revokes the sign-in and removes everything copied through it", async () => {
    expect(await nick.disconnect()).toEqual({ unlinkedJobs: 1 });
    expect(calls.some(c => c.url === "/oauth/revoke")).toBe(true);
    for (const table of [
      "procore_connections",
      "procore_links",
      "procore_records",
    ]) {
      const [rows] = await pool.query(`SELECT COUNT(*) AS n FROM ${table}`);
      expect((rows as { n: number }[])[0].n).toBe(0);
    }
    expect((await nick.job({ projectId: 1 })).link).toBeNull();
  });
});
