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
import type { SecurityData } from "./security/access";

const state = vi.hoisted(() => ({ d: null as any, editor: true }));
vi.mock("./db", () => ({ db: async () => state.d }));
// who may do what is guard.ts's own test; here a switch decides whether the caller is an editor
vi.mock("./security/guard", async original => ({
  ...(await original<typeof import("./security/guard")>()),
  requireJobModule: async () => undefined,
  hasPriv: async () => state.editor,
}));
import { drawingsRouter } from "./routers/drawings";

const sec = { isAdmin: false } as unknown as SecurityData;
const as = (id: number, editor = false) => {
  state.editor = editor;
  return drawingsRouter.createCaller({
    user: { id, name: `User ${id}`, isActive: true, role: "user" },
    sec: Promise.resolve(sec),
  } as any);
};
const cloud = (x: number, note?: string) => ({
  rev: 0,
  page: 1,
  kind: "cloud" as const,
  points: [
    [x, 0.1],
    [x + 0.1, 0.2],
  ] as [number, number][],
  color: "#E8590C",
  note,
});

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("markup changes against real MySQL", () => {
  const name = `keystone_marks_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const rows = async () =>
    (await pool.query("SELECT * FROM drawing_marks ORDER BY id"))[0] as any[];

  beforeAll(async () => {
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
    await pool.query("INSERT INTO workspaces(id,name) VALUES(1,'Main')");
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'J1','Job','active')"
    );
    await pool.query(
      "INSERT INTO drawing_sheets(id,projectId,sheetNumber,sheetKey,title) VALUES(20,1,'S-101','S101','Plan'),(21,1,'S-102','S102','Plan')"
    );
    await pool.query(
      "INSERT INTO drawing_revisions(sheetId,number,state) VALUES(20,0,'issued'),(21,0,'issued')"
    );
  });
  beforeEach(() => pool.query("DELETE FROM drawing_marks"));
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin?.end();
  });

  it("adds several markups in one call, numbered in order, with their style", async () => {
    const r = await as(7).applyMarks({
      sheetId: 20,
      add: [
        cloud(0.1, "Check weld"),
        { ...cloud(0.3), kind: "rect", style: { w: 3, dash: "dashed" } },
        cloud(0.5),
      ],
    });
    expect(r.added.map(a => a.label)).toEqual(["N1", null, "N2"]);
    const saved = await rows();
    expect(saved[1]).toMatchObject({
      style: { w: 3, dash: "dashed" },
      status: "open",
      createdBy: 7,
    });
  });

  it("brings a removed markup back as the same record", async () => {
    const { added } = await as(7).applyMarks({
      sheetId: 20,
      add: [cloud(0.1, "Check weld")],
    });
    const { id } = added[0];
    await as(8).applyMarks({
      sheetId: 20,
      update: [{ id, status: "accepted" }],
    });
    await as(7).applyMarks({ sheetId: 20, remove: [id] });
    expect((await as(7).marks({ sheetId: 20 })).marks).toEqual([]);
    // a number is never given out twice, even while its markup is hidden
    const next = await as(7).applyMarks({ sheetId: 20, add: [cloud(0.4)] });
    expect(next.added[0].label).toBe("N2");
    await as(7).applyMarks({ sheetId: 20, restore: [id] });
    const back = (await as(7).marks({ sheetId: 20 })).marks.find(
      m => m.id === id
    );
    expect(back).toMatchObject({
      label: "N1",
      note: "Check weld",
      status: "accepted",
      statusBy: 8,
      createdBy: 7,
    });
  });

  it("lets a reviewer set status on someone else's markup, but not change or remove it", async () => {
    const { added } = await as(7).applyMarks({
      sheetId: 20,
      add: [cloud(0.1)],
    });
    const { id } = added[0];
    await as(8).applyMarks({
      sheetId: 20,
      update: [{ id, status: "rejected" }],
    });
    for (const change of [
      { update: [{ id, color: "#000000" }] },
      { update: [{ id, status: "open" as const, note: "mine now" }] },
      { remove: [id] },
    ])
      await expect(
        as(8).applyMarks({ sheetId: 20, ...change })
      ).rejects.toThrow(/author or an editor/);
    await as(8, true).applyMarks({
      sheetId: 20,
      update: [{ id, note: "Editor" }],
    });
    expect((await rows())[0]).toMatchObject({
      status: "rejected",
      statusBy: 8,
      note: "Editor",
      color: "#E8590C",
    });
    await as(8).applyMarks({ sheetId: 20, update: [{ id, status: "open" }] });
    expect((await rows())[0]).toMatchObject({ statusBy: null, statusAt: null });
  });

  it("does nothing at all when one change in the batch is refused", async () => {
    const mine = await as(7).applyMarks({ sheetId: 20, add: [cloud(0.1)] });
    const theirs = await as(8).applyMarks({ sheetId: 20, add: [cloud(0.3)] });
    await expect(
      as(7).applyMarks({
        sheetId: 20,
        add: [cloud(0.6)],
        update: [{ id: mine.added[0].id, color: "#000000" }],
        remove: [theirs.added[0].id],
      })
    ).rejects.toThrow(/author or an editor/);
    const saved = await rows();
    expect(saved).toHaveLength(2);
    expect(saved[0].color).toBe("#E8590C");
  });

  it("refuses a markup from another sheet, too few points and a missing revision", async () => {
    const other = await as(7).applyMarks({ sheetId: 21, add: [cloud(0.1)] });
    await expect(
      as(7).applyMarks({ sheetId: 20, remove: [other.added[0].id] })
    ).rejects.toThrow(/no longer on this sheet/);
    await expect(
      as(7).applyMarks({
        sheetId: 20,
        add: [{ ...cloud(0.1), kind: "callout" }],
      })
    ).rejects.toThrow(/at least 3 points/);
    await expect(
      as(7).applyMarks({ sheetId: 20, add: [{ ...cloud(0.1), rev: 4 }] })
    ).rejects.toThrow(/no Rev 4/);
  });

  it("clears markups for good once they have been gone 30 days", async () => {
    const { added } = await as(7).applyMarks({
      sheetId: 20,
      add: [cloud(0.1), cloud(0.3)],
    });
    await as(7).applyMarks({ sheetId: 20, remove: [added[0].id] });
    await pool.query(
      "UPDATE drawing_marks SET deletedAt = NOW() - INTERVAL 31 DAY WHERE id = ?",
      [added[0].id]
    );
    await as(7).applyMarks({ sheetId: 20, remove: [added[1].id] });
    expect((await rows()).map(r => r.id)).toEqual([added[1].id]);
  });
});
