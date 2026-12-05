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

const state = vi.hoisted(() => ({
  d: null as any,
  blockedJob: 0,
  readOnly: false,
  visible: [1, 2],
  stored: [] as { key: string; bytes: Buffer; type: string }[],
}));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../storage", () => ({
  storagePut: async (key: string, bytes: Buffer, type: string) => {
    state.stored.push({ key, bytes, type });
    return { key, url: `/files/${key}` };
  },
}));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    visibleProjects: async () => state.visible,
    requireJobModule: async (
      _ctx: unknown,
      projectId: number,
      privilege = "project.view"
    ) => {
      if (projectId === state.blockedJob || !state.visible.includes(projectId))
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Missing privilege: project.view",
        });
      if (state.readOnly && privilege !== "project.view")
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Missing privilege: ${privilege}`,
        });
      return {};
    },
  };
});
import { connectRouter } from "./connect";
import { microsoftRouter } from "./microsoft";
import { setConnectFetch } from "../services/connect/oauth";
import { setGraphFetch } from "../services/microsoft/graph";
import {
  sweepCalendars,
  removeJobCalendarForAll,
} from "../services/microsoft/calendar";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("Microsoft 365 against real MySQL", () => {
  const name = `keystone_m365_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const keyDir = mkdtempSync(path.join(tmpdir(), "m365-key-"));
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
  const m365 = (id = 7) => microsoftRouter.createCaller(ctx(id));

  // ---- Stand-in for Microsoft: sign-in, and the parts of Graph this app calls. ----
  const graph = {
    calls: [] as string[],
    tokenBodies: [] as URLSearchParams[],
    events: new Map<string, any>(),
    calendars: [] as { id: string; name: string }[],
    nextEvent: 1,
    fail: 0,
  };
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fakeSignIn: typeof fetch = async (input, init) => {
    const body = new URLSearchParams(String(init?.body));
    graph.tokenBodies.push(body);
    expect(String(input)).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/token"
    );
    if (body.get("code") === "bad-code-000")
      return json(
        { error: "invalid_grant", error_description: "secret detail" },
        400
      );
    return json({
      access_token: `access-${graph.tokenBodies.length}`,
      refresh_token: `refresh-${graph.tokenBodies.length}`,
      expires_in: 3600,
    });
  };
  const fakeGraph: typeof fetch = async (input, init) => {
    const at = new URL(String(input));
    const method = init?.method ?? "GET";
    const p = at.pathname.replace("/v1.0", "");
    graph.calls.push(`${method} ${p}`);
    expect(at.origin).toBe("https://graph.microsoft.com");
    expect((init?.headers as Record<string, string>).Authorization).toMatch(
      /^Bearer access-/
    );
    if (graph.fail) return json({ error: {} }, graph.fail);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (p === "/me") return json({ mail: "nick@fmsteel.example" });
    if (p === "/me/drive/root/children")
      return json({
        value: [
          { id: "F1", name: "Madison", folder: { childCount: 2 } },
          {
            id: "A1",
            name: "E-101.pdf",
            size: 1200,
            file: { mimeType: "application/pdf" },
          },
          { id: "BIG", name: "model.ifc", size: 80_000_000, file: {} },
        ],
      });
    if (p === "/me/drive/items/A1")
      return json({
        id: "A1",
        name: "E-101.pdf",
        size: 1200,
        file: { mimeType: "application/pdf" },
      });
    if (p === "/me/drive/items/F1")
      return json({ id: "F1", name: "Madison", folder: {} });
    if (p === "/me/drive/items/BIG")
      return json({ id: "BIG", name: "model.ifc", size: 80_000_000, file: {} });
    if (p === "/me/drive/items/A1/content")
      return new Response(Buffer.from("PDF-BYTES"), { status: 200 });
    if (p === "/me/messages" && method === "GET")
      return json({
        value: [
          {
            id: "M1",
            subject: "RE: Stair 2 embeds / RFI 14",
            from: {
              emailAddress: {
                name: "Chance (GC)",
                address: "chance@gc.example",
              },
            },
            receivedDateTime: "2026-12-03T17:04:00Z",
            hasAttachments: true,
            bodyPreview: "See attached sketch.",
          },
        ],
        search: at.searchParams.get("$search"),
      });
    if (p === "/me/messages/M1")
      return json({
        id: "M1",
        subject: "RE: Stair 2 embeds / RFI 14",
        from: { emailAddress: { name: "Chance (GC)" } },
        receivedDateTime: "2026-12-03T17:04:00Z",
        hasAttachments: true,
      });
    if (p === "/me/messages/M1/$value")
      return new Response(
        Buffer.from("From: chance\r\nSubject: RE\r\n\r\nbody"),
        { status: 200 }
      );
    if (p === "/me/messages/M1/attachments")
      return json({
        value: [
          {
            "@odata.type": "#microsoft.graph.fileAttachment",
            id: "AT1",
            name: "SK-14.pdf",
            size: 900,
            contentType: "application/pdf",
            isInline: false,
          },
          {
            "@odata.type": "#microsoft.graph.fileAttachment",
            id: "AT2",
            name: "logo.png",
            size: 100,
            isInline: true,
          },
          {
            "@odata.type": "#microsoft.graph.itemAttachment",
            id: "AT3",
            name: "Forwarded",
            size: 100,
            isInline: false,
          },
        ],
      });
    if (p === "/me/messages/M1/attachments/AT1")
      return json({
        id: "AT1",
        name: "SK-14.pdf",
        contentBytes: Buffer.from("SKETCH").toString("base64"),
      });
    if (p === "/me/calendars" && method === "GET")
      return json({ value: graph.calendars });
    if (p === "/me/calendars" && method === "POST") {
      const made = { id: "CAL1", name: body.name };
      graph.calendars.push(made);
      return json(made);
    }
    if (p === "/me/calendars/CAL1/events" && method === "POST") {
      const id = `EV${graph.nextEvent++}`;
      graph.events.set(id, body);
      return json({ id });
    }
    const event = p.match(/^\/me\/events\/(EV\d+)$/);
    if (event && method === "PATCH") {
      if (!graph.events.has(event[1])) return json({}, 404);
      graph.events.set(event[1], body);
      return json({ id: event[1] });
    }
    if (event && method === "DELETE") {
      const had = graph.events.delete(event[1]);
      return new Response(null, { status: had ? 204 : 404 });
    }
    return json({ error: { message: `unexpected ${method} ${p}` } }, 500);
  };

  /** Connect user 7 (or another) through the whole sign-in. */
  const signIn = async (id = 7) => {
    const { url: address } = await connect(id).begin({ provider: "microsoft" });
    const stateValue = new URL(address).searchParams.get("state")!;
    return connect(id).finish({
      provider: "microsoft",
      code: "good-code-000",
      state: stateValue,
    });
  };

  beforeAll(async () => {
    process.env.CONTROL_SECRET_KEY = "k".repeat(48);
    process.env.CONTROL_KEY_FILE = path.join(keyDir, "key");
    process.env.MICROSOFT_CLIENT_ID = "client-id";
    process.env.MICROSOFT_CLIENT_SECRET = "client-secret";
    process.env.MICROSOFT_REDIRECT_URI =
      "https://start.example.test/api/integrations/microsoft/callback";
    admin = mysql.createPool(url!);
    await admin.query(`CREATE DATABASE ${name}`);
    const uri = new URL(url!);
    uri.pathname = "/" + name;
    pool = mysql.createPool({ uri: uri.toString(), connectionLimit: 4 });
    state.d = drizzle(pool);
    for (const file of readdirSync("drizzle")
      .filter(f => /^\d+.*\.sql$/.test(f))
      .sort()) {
      for (const statement of readFileSync("drizzle/" + file, "utf8")
        .split("--> statement-breakpoint")
        .filter(s => s.trim()))
        await pool.query(statement);
    }
    setConnectFetch(fakeSignIn);
    setGraphFetch(fakeGraph);
  }, 60_000);
  afterAll(async () => {
    setConnectFetch(null);
    setGraphFetch(null);
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
    rmSync(keyDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    Object.assign(state, {
      blockedJob: 0,
      readOnly: false,
      visible: [1, 2],
      stored: [],
    });
    Object.assign(graph, {
      calls: [],
      tokenBodies: [],
      calendars: [],
      nextEvent: 1,
      fail: 0,
    });
    graph.events.clear();
    for (const table of [
      "oauth_connections",
      "oauth_states",
      "calendar_subscriptions",
      "calendar_events",
      "documents",
      "document_versions",
      "document_folders",
      "deliveries",
      "tasks",
      "activities",
      "projects",
      "users",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'25-014','Madison School','active'),(2,1,'26-006','CAMI','active')"
    );
    await pool.query(
      "INSERT INTO users(id,openId,name,email,role,isActive) VALUES(7,'o7','Nick','nick@example.invalid','user',1),(8,'o8','Other','other@example.invalid','user',1)"
    );
  });

  it("connects with PKCE, seals the tokens, and shows who is signed in", async () => {
    expect((await connect().status())[0]).toMatchObject({
      key: "microsoft",
      available: true,
      connected: false,
    });
    const { url: address } = await connect().begin({ provider: "microsoft" });
    const at = new URL(address);
    expect(at.origin + at.pathname).toBe(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
    );
    expect(at.searchParams.get("code_challenge_method")).toBe("S256");
    expect(at.searchParams.get("scope")).toBe(
      "offline_access User.Read Files.Read Mail.Read Calendars.ReadWrite"
    );
    expect(at.searchParams.get("redirect_uri")).toBe(
      "https://start.example.test/api/integrations/microsoft/callback"
    );
    const done = await connect().finish({
      provider: "microsoft",
      code: "good-code-000",
      state: at.searchParams.get("state")!,
    });
    expect(done.account).toBe("nick@fmsteel.example");
    // The verifier sent matches the challenge shown at sign-in.
    const { createHash } = await import("node:crypto");
    expect(
      createHash("sha256")
        .update(graph.tokenBodies[0].get("code_verifier")!)
        .digest("base64url")
    ).toBe(at.searchParams.get("code_challenge"));
    const [[row]] = (await pool.query(
      "SELECT * FROM oauth_connections"
    )) as any;
    expect(row.account).toBe("nick@fmsteel.example");
    expect(row.sealedTokens).not.toContain("access-");
    expect(row.sealedTokens).not.toContain("refresh-");
    expect((await connect().status())[0]).toMatchObject({
      connected: true,
      account: "nick@fmsteel.example",
    });
    // Someone else is not connected by it.
    expect((await connect(8).status())[0].connected).toBe(false);
  });

  it("refuses a sign-in that was not started by this person, was used, or was refused by Microsoft", async () => {
    const { url: address } = await connect().begin({ provider: "microsoft" });
    const stateValue = new URL(address).searchParams.get("state")!;
    await expect(
      connect(8).finish({
        provider: "microsoft",
        code: "good-code-000",
        state: stateValue,
      })
    ).rejects.toThrow(/expired/);
    // Still usable by the person who started it, once.
    const again = await connect().begin({ provider: "microsoft" });
    const second = new URL(again.url).searchParams.get("state")!;
    await connect().finish({
      provider: "microsoft",
      code: "good-code-000",
      state: second,
    });
    await expect(
      connect().finish({
        provider: "microsoft",
        code: "good-code-000",
        state: second,
      })
    ).rejects.toThrow(/expired/);
    const third = new URL(
      (await connect().begin({ provider: "microsoft" })).url
    ).searchParams.get("state")!;
    const refused = connect().finish({
      provider: "microsoft",
      code: "bad-code-000",
      state: third,
    });
    await expect(refused).rejects.toThrow(/expired, was already used/);
    await expect(refused).rejects.not.toThrow(/secret detail/);
  });

  it("lists OneDrive and copies a picked file into the job's folder", async () => {
    await signIn();
    const listed = await m365().driveList({});
    expect(listed.items.map(i => [i.name, i.isFolder, i.tooLarge])).toEqual([
      ["Madison", true, false],
      ["E-101.pdf", false, false],
      ["model.ifc", false, true],
    ]);
    const [folder] = (await pool.query(
      "INSERT INTO document_folders(projectId,name) VALUES(1,'Drawings')"
    )) as any;
    const result = await m365().driveImport({
      projectId: 1,
      folderId: folder.insertId,
      itemIds: ["A1", "F1", "BIG"],
    });
    expect(result.filed).toEqual(["E-101.pdf"]);
    expect(result.skipped.map(s => s.name)).toEqual(["Madison", "model.ifc"]);
    const [docs] = (await pool.query(
      "SELECT d.name, d.folderId, d.category, v.fileName, v.size, v.notes FROM documents d JOIN document_versions v ON v.documentId=d.id"
    )) as any;
    expect(docs).toEqual([
      {
        name: "E-101",
        folderId: folder.insertId,
        category: "other",
        fileName: "E-101.pdf",
        size: 9,
        notes: "Copied from OneDrive",
      },
    ]);
    expect(state.stored[0].bytes.toString()).toBe("PDF-BYTES");
    // Read-only at Microsoft: nothing but GET was sent for files.
    expect(graph.calls.filter(c => !c.startsWith("GET "))).toEqual([]);
  });

  it("will not copy into a job the person cannot change, or a folder on another job", async () => {
    await signIn();
    state.readOnly = true;
    await expect(
      m365().driveImport({ projectId: 1, itemIds: ["A1"] })
    ).rejects.toThrow(/Missing privilege/);
    state.readOnly = false;
    const [other] = (await pool.query(
      "INSERT INTO document_folders(projectId,name) VALUES(2,'CAMI only')"
    )) as any;
    await expect(
      m365().driveImport({
        projectId: 1,
        folderId: other.insertId,
        itemIds: ["A1"],
      })
    ).rejects.toThrow(/no longer exists/);
    await expect(
      m365().mailFile({
        projectId: 1,
        folderId: other.insertId,
        messageId: "M1",
      })
    ).rejects.toThrow(/no longer exists/);
    expect(state.stored).toEqual([]);
    // An id that is not an id never reaches Microsoft.
    await expect(
      m365().driveImport({ projectId: 1, itemIds: ["../../me/messages"] })
    ).rejects.toThrow(/not valid/);
  });

  it("searches mail as typed and files an email with its real attachments", async () => {
    await signIn();
    const found = await m365().mailSearch({ query: 'stair 2" OR from:boss' });
    expect(found.messages[0]).toMatchObject({
      id: "M1",
      subject: "RE: Stair 2 embeds / RFI 14",
      from: "Chance (GC)",
      hasAttachments: true,
    });
    const result = await m365().mailFile({ projectId: 1, messageId: "M1" });
    expect(result.filed).toEqual(["RE Stair 2 embeds RFI 14.eml", "SK-14.pdf"]);
    expect(result.skipped.map(s => s.name)).toEqual(["Forwarded"]);
    const [docs] = (await pool.query(
      "SELECT d.name, d.category, v.fileName, v.mimeType, v.notes FROM documents d JOIN document_versions v ON v.documentId=d.id ORDER BY d.id"
    )) as any;
    expect(docs[0]).toMatchObject({
      name: "RE Stair 2 embeds RFI 14",
      category: "correspondence",
      mimeType: "message/rfc822",
      notes: "Email from Chance (GC), received 2026-12-03",
    });
    expect(docs[1]).toMatchObject({ name: "SK-14", fileName: "SK-14.pdf" });
    expect(state.stored[1].bytes.toString()).toBe("SKETCH");
    expect(graph.calls.filter(c => !c.startsWith("GET "))).toEqual([]);
  });

  it("keeps a job's deliveries and milestones on the calendar: adds, changes, removes, never duplicates", async () => {
    await signIn();
    await pool.query(
      "INSERT INTO deliveries(id,projectId,loadNumber,description,needDate,promisedDate,status) VALUES(11,1,'001','L2 columns','2026-12-10','2026-12-09','scheduled'),(12,1,'002',NULL,'2026-12-15',NULL,'scheduled')"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,name,kind,startDate,finishDate,wbs) VALUES(21,1,'Top out','milestone','2027-01-15','2027-01-15','3.9'),(22,1,'Erect L2','task','2026-12-10','2026-12-20','3.1')"
    );
    expect(await m365().calendarPreview({ projectId: 1 })).toEqual({
      deliveries: 2,
      milestones: 1,
    });
    const first = await m365().calendarSet({ projectId: 1, on: true });
    expect(first).toMatchObject({ on: true, added: 3, changed: 0, removed: 0 });
    expect(graph.calendars).toEqual([{ id: "CAL1", name: "SteelBuild Pro" }]);
    expect(
      [...graph.events.values()].map(e => [
        e.subject,
        e.start.dateTime,
        e.end.dateTime,
        e.isAllDay,
      ])
    ).toEqual([
      [
        "25-014: Load 001 delivery",
        "2026-12-09T00:00:00",
        "2026-12-10T00:00:00",
        true,
      ],
      [
        "25-014: Load 002 delivery",
        "2026-12-15T00:00:00",
        "2026-12-16T00:00:00",
        true,
      ],
      ["25-014: Top out", "2027-01-15T00:00:00", "2027-01-16T00:00:00", true],
    ]);

    // Nothing changed: nothing is sent.
    graph.calls.length = 0;
    expect(await m365().calendarSync({ projectId: 1 })).toMatchObject({
      added: 0,
      changed: 0,
      removed: 0,
    });
    expect(graph.calls.filter(c => !c.startsWith("GET "))).toEqual([]);

    // A promise date moves, a load arrives, a milestone is added.
    await pool.query(
      "UPDATE deliveries SET promisedDate='2026-12-11' WHERE id=11"
    );
    await pool.query(
      "UPDATE deliveries SET receivedDate='2026-12-14', status='received' WHERE id=12"
    );
    await pool.query(
      "INSERT INTO tasks(id,projectId,name,kind,startDate,finishDate) VALUES(23,1,'Punch complete','milestone','2027-02-01','2027-02-01')"
    );
    expect(await m365().calendarSync({ projectId: 1 })).toMatchObject({
      added: 1,
      changed: 1,
      removed: 1,
    });
    expect(graph.events.size).toBe(3);
    expect(graph.events.get("EV1").start.dateTime).toBe("2026-12-11T00:00:00");
    expect(graph.events.has("EV2")).toBe(false);

    // The person deleted an entry in Outlook: the next change puts it back, once.
    graph.events.delete("EV1");
    await pool.query(
      "UPDATE deliveries SET promisedDate='2026-12-12' WHERE id=11"
    );
    expect(await m365().calendarSync({ projectId: 1 })).toMatchObject({
      added: 1,
    });
    expect(graph.events.size).toBe(3);

    const shown = await m365().calendar();
    expect(shown.jobs.map(j => [j.code, j.on])).toEqual([
      ["25-014", true],
      ["26-006", false],
    ]);

    // Off: this app's entries are taken down and forgotten.
    await m365().calendarSet({ projectId: 1, on: false });
    expect(graph.events.size).toBe(0);
    const [[left]] = (await pool.query(
      "SELECT (SELECT COUNT(*) FROM calendar_events) e, (SELECT COUNT(*) FROM calendar_subscriptions) s"
    )) as any;
    expect(left).toEqual({ e: 0, s: 0 });
  });

  it("takes a job off the calendar of someone who can no longer see it", async () => {
    await signIn();
    await pool.query(
      "INSERT INTO deliveries(id,projectId,loadNumber,promisedDate,status) VALUES(11,1,'001','2026-12-09','scheduled')"
    );
    await m365().calendarSet({ projectId: 1, on: true });
    expect(graph.events.size).toBe(1);
    await pool.query(
      "UPDATE calendar_subscriptions SET lastSyncAt = NOW() - INTERVAL 1 DAY"
    );
    state.visible = [2];
    await sweepCalendars();
    expect(graph.events.size).toBe(0);
    const [[left]] = (await pool.query(
      "SELECT COUNT(*) n FROM calendar_subscriptions"
    )) as any;
    expect(left.n).toBe(0);
    // And it cannot be turned on for a job out of reach.
    await expect(
      m365().calendarSet({ projectId: 1, on: true })
    ).rejects.toThrow(/Missing privilege/);
  });

  it("takes a deleted job's entries off the calendar instead of leaving them behind", async () => {
    await signIn();
    await pool.query(
      "INSERT INTO deliveries(id,projectId,loadNumber,promisedDate,status) VALUES(11,1,'001','2026-12-09','scheduled')"
    );
    await m365().calendarSet({ projectId: 1, on: true });
    expect(graph.events.size).toBe(1);
    await removeJobCalendarForAll(1);
    expect(graph.events.size).toBe(0);
    const [[left]] = (await pool.query(
      "SELECT (SELECT COUNT(*) FROM calendar_events) e, (SELECT COUNT(*) FROM calendar_subscriptions) s"
    )) as any;
    expect(left).toEqual({ e: 0, s: 0 });
  });

  it("disconnecting takes the calendar entries down, destroys the sign-in and keeps filed documents", async () => {
    await signIn();
    await pool.query(
      "INSERT INTO deliveries(id,projectId,loadNumber,promisedDate,status) VALUES(11,1,'001','2026-12-09','scheduled')"
    );
    await m365().calendarSet({ projectId: 1, on: true });
    await m365().driveImport({ projectId: 1, itemIds: ["A1"] });
    expect(await connect().disconnect({ provider: "microsoft" })).toEqual({
      calendarsRemoved: 1,
    });
    expect(graph.events.size).toBe(0);
    const [[left]] = (await pool.query(
      "SELECT (SELECT COUNT(*) FROM oauth_connections) c, (SELECT COUNT(*) FROM calendar_events) e, (SELECT COUNT(*) FROM documents) d"
    )) as any;
    expect(left).toEqual({ c: 0, e: 0, d: 1 });
    await expect(m365().driveList({})).rejects.toThrow(/not connected/);
  });

  it("says plainly when Microsoft refuses, without passing its details on", async () => {
    await signIn();
    graph.fail = 403;
    await expect(m365().driveList({})).rejects.toThrow(
      /administrator may need to approve/
    );
    graph.fail = 429;
    await expect(m365().mailSearch({})).rejects.toThrow(/limiting requests/);
  });

  it("is not offered when the server has no Microsoft settings", async () => {
    const saved = process.env.MICROSOFT_CLIENT_SECRET;
    delete process.env.MICROSOFT_CLIENT_SECRET;
    try {
      expect((await connect().status())[0]).toMatchObject({
        available: false,
        connected: false,
      });
      await expect(connect().begin({ provider: "microsoft" })).rejects.toThrow(
        /not set up/
      );
    } finally {
      process.env.MICROSOFT_CLIENT_SECRET = saved;
    }
  });
});
