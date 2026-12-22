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
import { photosRouter } from "./photos";

const url = process.env.POSTING_TEST_MYSQL;
(url ? describe : describe.skip)("job photos against real MySQL", () => {
  const name = `keystone_photos_test_${Date.now()}`;
  let admin: Pool, pool: Pool;
  const api = photosRouter.createCaller({
    user: {
      id: 7,
      name: "Pat",
      isActive: true,
      accessType: "full",
      role: "user",
    },
  } as any);
  const photo = async (
    projectId: number,
    name: string,
    cols: Record<string, unknown> = {},
    mimeType = "image/jpeg"
  ) => {
    const row = { projectId, name, category: "photos", ...cols };
    const [r] = (await pool.query("INSERT INTO documents SET ?", [row])) as any;
    await pool.query("INSERT INTO document_versions SET ?", [
      {
        documentId: r.insertId,
        revision: "1",
        fileKey: `k/${name}`,
        url: `/f/${name}`,
        fileName: name,
        mimeType,
        uploadedBy: 7,
        createdAt: new Date("2026-12-01T12:00:00Z"),
      },
    ]);
    return r.insertId as number;
  };
  const names = async (filter: object = {}) =>
    (await api.list({ projectId: 1, ...filter })).photos.map(p => p.name);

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
  });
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
      "document_versions",
      "documents",
      "daily_reports",
      "activities",
      "projects",
      "users",
    ])
      await pool.query(`DELETE FROM ${table}`);
    await pool.query("INSERT INTO users(id,openId,name) VALUES(7,'u7','Pat')");
    await pool.query(
      "INSERT INTO projects(id,workspaceId,code,name) VALUES(1,1,'26-006','Harbor'),(2,1,'25-014','Madison')"
    );
    await pool.query(
      "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(5,1,'2026-12-10','approved')"
    );
  });

  it("lists the job's photos newest first, by when they were taken, and leaves out other files and jobs", async () => {
    await photo(1, "uploaded-only.jpg");
    await photo(1, "report.jpg", {
      entityType: "dailyReport",
      entityId: 5,
      takenAt: new Date("2026-12-10T15:00:00Z"),
    });
    await photo(1, "older.jpg", { takenAt: new Date("2026-11-20T15:00:00Z") });
    await photo(1, "removed.jpg", { isDeleted: true });
    await photo(1, "spec.pdf", {}, "application/pdf");
    await photo(2, "other-job.jpg");
    const r = await api.list({ projectId: 1 });
    expect(r.total).toBe(3);
    expect(r.photos.map(p => p.name)).toEqual([
      "report.jpg",
      "uploaded-only.jpg",
      "older.jpg",
    ]);
    expect(r.photos[0].source).toEqual({
      kind: "daily",
      label: "2026-12-10",
      link: "/jobs/1/daily/5",
    });
    expect(r.photos[0].uploaderName).toBe("Pat");
    expect(r.photos[1].source).toBeNull();
    const first = await api.list({ projectId: 1, limit: 1 });
    expect([first.photos.length, first.total]).toEqual([1, 3]);
  });

  it("filters by location, words, source and dates", async () => {
    await photo(1, "a.jpg", {
      photoLocation: "Level 2, C/4",
      photoRef: "B214",
      entityType: "dailyReport",
      entityId: 5,
      takenAt: new Date("2026-12-10T15:00:00Z"),
    });
    await photo(1, "b.jpg", {
      photoLocation: "Roof",
      photoNote: "50% decked",
      takenAt: new Date("2026-12-12T15:00:00Z"),
    });
    expect(await names({ location: "Roof" })).toEqual(["b.jpg"]);
    expect(await names({ search: "b214" })).toEqual(["a.jpg"]);
    expect(await names({ search: "50%" })).toEqual(["b.jpg"]);
    expect(await names({ search: "5%d" })).toEqual([]);
    expect(await names({ source: "daily" })).toEqual(["a.jpg"]);
    expect(await names({ source: "job" })).toEqual(["b.jpg"]);
    expect(await names({ before: new Date("2026-12-12T00:00:00Z") })).toEqual([
      "a.jpg",
    ]);
    expect(await names({ since: new Date("2026-12-12T00:00:00Z") })).toEqual([
      "b.jpg",
    ]);
    expect(await api.locations({ projectId: 1 })).toEqual([
      "Level 2, C/4",
      "Roof",
    ]);
  });

  it("changes a photo's details only for someone who may upload, and only on a photo", async () => {
    const id = await photo(1, "a.jpg", {
      takenAt: new Date("2026-12-10T15:00:00Z"),
    });
    await api.setDetails({ id, location: " Grid A/1 ", ref: "C12", note: "" });
    const [p] = (await api.list({ projectId: 1 })).photos;
    expect([p.location, p.ref, p.note]).toEqual(["Grid A/1", "C12", null]);
    expect(p.takenAt).toEqual(new Date("2026-12-10T15:00:00Z"));
    state.readOnly = true;
    await expect(api.setDetails({ id, location: "x" })).rejects.toThrow(
      /document.upload/
    );
    state.readOnly = false;
    const pdf = await photo(1, "spec.pdf", {}, "application/pdf");
    await expect(api.setDetails({ id: pdf, location: "x" })).rejects.toThrow(
      /not a photo/
    );
    state.blockedJob = 1;
    await expect(api.list({ projectId: 1 })).rejects.toThrow(/project.view/);
  });
});
