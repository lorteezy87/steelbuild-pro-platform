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

const state = vi.hoisted(() => ({
  d: null as any,
  blockedJob: 0,
  readOnly: false,
}));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../security/guard", async importOriginal => {
  const { TRPCError } = await import("@trpc/server");
  return {
    ...(await importOriginal<typeof import("../security/guard")>()),
    requireJobModule: async (
      _ctx: unknown,
      projectId: number,
      privilege = "project.view"
    ) => {
      if (projectId === state.blockedJob)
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
import { documentFoldersRouter } from "./documentFolders";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("document folders against real MySQL", () => {
  const name = `keystone_docfolders_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = documentFoldersRouter.createCaller({
    user: {
      id: 7,
      name: "Pat",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);
  const doc = async (
    projectId: number,
    title: string,
    folderId: number | null
  ) =>
    (
      (await pool.query(
        "INSERT INTO documents(projectId,name,folderId) VALUES(?,?,?)",
        [projectId, title, folderId]
      )) as any
    )[0].insertId as number;
  const where = async (id: number) =>
    (
      (await pool.query("SELECT folderId FROM documents WHERE id=?", [
        id,
      ])) as any
    )[0][0].folderId as number | null;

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
    state.readOnly = false;
    for (const table of [
      "document_folders",
      "documents",
      "activities",
      "projects",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'26-006','Harbor'),(2,1,'25-014','Madison')"
    );
  });

  it("makes folders and subfolders, and counts what is in them", async () => {
    const drawings = await api.create({ projectId: 1, name: "  Drawings " });
    const erection = await api.create({
      projectId: 1,
      parentId: drawings.id,
      name: "Erection",
    });
    await doc(1, "E-101", erection.id);
    await doc(1, "E-102", erection.id);
    await doc(1, "Cover sheet", drawings.id);
    await doc(1, "Loose letter", null);
    await pool.query("UPDATE documents SET isDeleted=1 WHERE name='E-102'");
    const listed = await api.list({ projectId: 1 });
    const byName = Object.fromEntries(listed.folders.map(f => [f.name, f]));
    expect(byName.Drawings).toMatchObject({
      parentId: null,
      documents: 1,
      documentsInside: 2,
    });
    expect(byName.Erection).toMatchObject({
      parentId: drawings.id,
      documents: 1,
      documentsInside: 1,
    });
    expect(listed.topLevelDocuments).toBe(1);
    // Another job sees none of it.
    expect((await api.list({ projectId: 2 })).folders).toEqual([]);
  });

  it("refuses a duplicate name in the same place and a bad name", async () => {
    const a = await api.create({ projectId: 1, name: "Submittals" });
    await expect(
      api.create({ projectId: 1, name: "submittals" })
    ).rejects.toThrow(/already here/);
    await expect(api.create({ projectId: 1, name: "a/b" })).rejects.toThrow(
      /cannot contain/
    );
    await expect(api.create({ projectId: 1, name: "   " })).rejects.toThrow(
      /Enter a folder name/
    );
    // The same name is fine somewhere else, and on another job.
    await api.create({ projectId: 1, parentId: a.id, name: "Submittals" });
    await api.create({ projectId: 2, name: "Submittals" });
  });

  it("will not put a folder inside a folder from another job", async () => {
    const other = await api.create({ projectId: 2, name: "Madison only" });
    await expect(
      api.create({ projectId: 1, parentId: other.id, name: "Sneak" })
    ).rejects.toThrow(/no longer exists/);
    const mine = await api.create({ projectId: 1, name: "Mine" });
    await expect(api.move({ id: mine.id, parentId: other.id })).rejects.toThrow(
      /no longer exists/
    );
    const id = await doc(1, "Harbor doc", null);
    await expect(
      api.moveDocuments({ projectId: 1, documentIds: [id], folderId: other.id })
    ).rejects.toThrow(/no longer exists/);
    expect(await where(id)).toBeNull();
  });

  it("renames, and refuses a name already used beside it", async () => {
    const a = await api.create({ projectId: 1, name: "RFIs" });
    await api.create({ projectId: 1, name: "Photos" });
    await api.rename({ id: a.id, name: "RFI log" });
    await expect(api.rename({ id: a.id, name: "photos" })).rejects.toThrow(
      /already here/
    );
    const names = (await api.list({ projectId: 1 })).folders.map(f => f.name);
    expect(names.sort()).toEqual(["Photos", "RFI log"]);
  });

  it("moves a folder with everything in it, never into itself", async () => {
    const a = await api.create({ projectId: 1, name: "A" });
    const b = await api.create({ projectId: 1, parentId: a.id, name: "B" });
    const c = await api.create({ projectId: 1, name: "C" });
    const inB = await doc(1, "In B", b.id);
    await expect(api.move({ id: a.id, parentId: b.id })).rejects.toThrow(
      /into itself/
    );
    await api.move({ id: a.id, parentId: c.id });
    const listed = await api.list({ projectId: 1 });
    expect(listed.folders.find(f => f.id === a.id)!.parentId).toBe(c.id);
    expect(listed.folders.find(f => f.id === b.id)!.parentId).toBe(a.id);
    expect(listed.folders.find(f => f.id === c.id)!.documentsInside).toBe(1);
    expect(await where(inB)).toBe(b.id);
    await api.move({ id: b.id, parentId: null });
    expect(
      (await api.list({ projectId: 1 })).folders.find(f => f.id === b.id)!
        .parentId
    ).toBeNull();
  });

  it("removing a folder deletes nothing: its contents move up", async () => {
    const top = await api.create({ projectId: 1, name: "Top" });
    const mid = await api.create({
      projectId: 1,
      parentId: top.id,
      name: "Mid",
    });
    const low = await api.create({
      projectId: 1,
      parentId: mid.id,
      name: "Low",
    });
    const inMid = await doc(1, "In mid", mid.id);
    const inLow = await doc(1, "In low", low.id);
    const result = await api.remove({ id: mid.id });
    expect(result).toMatchObject({ movedDocuments: 1, movedFolders: 1 });
    const listed = await api.list({ projectId: 1 });
    expect(listed.folders.map(f => f.name).sort()).toEqual(["Low", "Top"]);
    expect(listed.folders.find(f => f.id === low.id)!.parentId).toBe(top.id);
    expect(await where(inMid)).toBe(top.id);
    expect(await where(inLow)).toBe(low.id);
    const [[{ n }]] = (await pool.query(
      "SELECT COUNT(*) n FROM documents WHERE isDeleted=0"
    )) as any;
    expect(n).toBe(2);
    // Removing it again is not an error.
    await api.remove({ id: mid.id });
  });

  it("will not remove a folder when that would put two folders with one name together", async () => {
    const top = await api.create({ projectId: 1, name: "Top" });
    await api.create({ projectId: 1, name: "Photos" });
    await api.create({ projectId: 1, parentId: top.id, name: "Photos" });
    await expect(api.remove({ id: top.id })).rejects.toThrow(/same name/);
    expect((await api.list({ projectId: 1 })).folders).toHaveLength(3);
  });

  it("files documents in a folder and back at the top level", async () => {
    const f = await api.create({ projectId: 1, name: "Delivery tickets" });
    const one = await doc(1, "Ticket 1", null);
    const two = await doc(1, "Ticket 2", null);
    const elsewhere = await doc(2, "Madison ticket", null);
    await api.moveDocuments({
      projectId: 1,
      documentIds: [one, two],
      folderId: f.id,
    });
    expect([await where(one), await where(two)]).toEqual([f.id, f.id]);
    // A document from another job cannot be pulled in.
    await expect(
      api.moveDocuments({
        projectId: 1,
        documentIds: [elsewhere],
        folderId: f.id,
      })
    ).rejects.toThrow(/no longer on this job/);
    expect(await where(elsewhere)).toBeNull();
    await api.moveDocuments({
      projectId: 1,
      documentIds: [one],
      folderId: null,
    });
    expect(await where(one)).toBeNull();
    const [log] = (await pool.query(
      "SELECT summary FROM activities WHERE action='move' ORDER BY id"
    )) as any;
    expect(log.map((r: any) => r.summary)).toEqual([
      "moved 2 documents to Delivery tickets",
      "moved Ticket 1 to Top level",
    ]);
  });

  it("lets a viewer browse and refuses every change", async () => {
    const f = await api.create({ projectId: 1, name: "Specs" });
    const id = await doc(1, "Spec 05 12 00", null);
    state.readOnly = true;
    expect((await api.list({ projectId: 1 })).folders).toHaveLength(1);
    for (const change of [
      () => api.create({ projectId: 1, name: "New" }),
      () => api.rename({ id: f.id, name: "Renamed" }),
      () => api.move({ id: f.id, parentId: null }),
      () => api.remove({ id: f.id }),
      () =>
        api.moveDocuments({ projectId: 1, documentIds: [id], folderId: f.id }),
    ])
      await expect(change()).rejects.toThrow(/Missing privilege/);
    state.readOnly = false;
    state.blockedJob = 1;
    await expect(api.list({ projectId: 1 })).rejects.toThrow(
      /Missing privilege/
    );
  });

  it("two people making the same folder at once get one folder", async () => {
    const results = await Promise.allSettled([
      api.create({ projectId: 1, name: "Closeout" }),
      api.create({ projectId: 1, name: "Closeout" }),
      api.create({ projectId: 1, name: "closeout" }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((await api.list({ projectId: 1 })).folders).toHaveLength(1);
  });
});
