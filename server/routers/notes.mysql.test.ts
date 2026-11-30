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
import { readFileSync, readdirSync } from "node:fs";

const state = vi.hoisted(() => ({ d: null as any, blockedJob: 0 }));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    requireJobModule: async (_ctx: unknown, projectId: number) => {
      if (projectId === state.blockedJob)
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Missing privilege: project.view",
        });
      return {};
    },
  };
});
import { likeTerm, notesRouter } from "./notes";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("running notes against real MySQL", () => {
  const name = `keystone_notes_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const as = (id: number) =>
    notesRouter.createCaller({
      user: {
        id,
        name: `U${id}`,
        isActive: true,
        accessType: "full",
        role: "user",
      },
    } as any);
  const nick = as(7),
    other = as(8);

  beforeAll(async () => {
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
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE ${name}`);
      await admin.end();
    }
  });
  beforeEach(async () => {
    state.blockedJob = 0;
    for (const table of ["user_notes", "projects"])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'26-006','Harbor'),(2,1,'25-014','Madison')"
    );
  });

  it("keeps a running log per job and in general, newest first, pinned on top", async () => {
    const first = await nick.add({
      projectId: 1,
      body: "  Stair 2 embeds blocked at L4.  ",
    });
    await pool.query(
      "UPDATE user_notes SET createdAt = createdAt - INTERVAL 2 DAY WHERE id = ?",
      [first.id]
    );
    const second = await nick.add({
      projectId: 1,
      body: "Called Chance re: FRPS treads.\nNo date yet.",
    });
    await nick.add({ projectId: 2, body: "Load 001 still late." });
    await nick.add({ projectId: null, body: "Renew OSHA 30." });

    const harbor = await nick.list({ projectId: 1 });
    expect(harbor.notes.map(n => n.body)).toEqual([
      "Called Chance re: FRPS treads.\nNo date yet.",
      "Stair 2 embeds blocked at L4.",
    ]);
    expect(harbor.notes[0]).toMatchObject({
      projectCode: "26-006",
      projectName: "Harbor",
      pinned: false,
      editedAt: null,
    });
    expect(
      (await nick.list({ projectId: null })).notes.map(n => n.body)
    ).toEqual(["Renew OSHA 30."]);
    expect((await nick.list({})).notes).toHaveLength(4);

    await nick.setPinned({ id: first.id, pinned: true });
    const pinned = await nick.list({ projectId: 1 });
    expect(pinned.notes.map(n => n.id)).toEqual([first.id, second.id]);
    expect(pinned.notes[0].editedAt).toBeNull(); // pinning is not an edit

    await nick.update({
      id: second.id,
      body: "Called Chance re: FRPS treads. Date is 12/2.",
    });
    const edited = (await nick.list({ projectId: 1 })).notes.find(
      n => n.id === second.id
    )!;
    expect(edited.body).toContain("12/2");
    expect(edited.editedAt).not.toBeNull();

    await nick.remove({ id: first.id });
    expect((await nick.list({ projectId: 1 })).notes.map(n => n.id)).toEqual([
      second.id,
    ]);
  });

  it("searches the text literally and reports when there are more notes than shown", async () => {
    await nick.add({ projectId: null, body: "Retainage is 5% not 10%" });
    await nick.add({ projectId: null, body: "Retainage 50 pct" });
    await nick.add({ projectId: null, body: "piece a_b" });
    await nick.add({ projectId: null, body: "piece axb" });
    expect((await nick.list({ search: "5%" })).notes.map(n => n.body)).toEqual([
      "Retainage is 5% not 10%",
    ]);
    expect((await nick.list({ search: "a_b" })).notes.map(n => n.body)).toEqual(
      ["piece a_b"]
    );
    expect((await nick.list({ search: "RETAINAGE" })).notes).toHaveLength(2);
    expect(likeTerm("50%_\\")).toBe("%50\\%\\_\\\\%");
    expect(await nick.list({ limit: 3 })).toMatchObject({
      more: true,
      notes: { length: 3 },
    });
    expect((await nick.list({ limit: 4 })).more).toBe(false);
  });

  it("is private: another person cannot see, change, pin or delete a note", async () => {
    const { id } = await nick.add({ projectId: 1, body: "Mine." });
    expect((await other.list({})).notes).toEqual([]);
    expect((await other.list({ projectId: 1 })).notes).toEqual([]);
    await expect(other.update({ id, body: "Theirs." })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(other.setPinned({ id, pinned: true })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(other.remove({ id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await nick.list({ projectId: 1 })).notes[0]).toMatchObject({
      body: "Mine.",
      pinned: false,
    });
  });

  it("needs access to the job for job notes, and rejects empty or oversized text", async () => {
    state.blockedJob = 2;
    await expect(nick.add({ projectId: 2, body: "x" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(nick.list({ projectId: 2 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(nick.add({ projectId: null, body: "   " })).rejects.toThrow(
      /Write something first/
    );
    await expect(
      nick.add({ projectId: null, body: "x".repeat(10_001) })
    ).rejects.toThrow(/10,000 characters/);
    expect(
      (await nick.add({ projectId: null, body: "x".repeat(10_000) })).id
    ).toBeGreaterThan(0);
  });
});
