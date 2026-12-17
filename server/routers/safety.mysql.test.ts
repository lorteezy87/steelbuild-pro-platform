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
import type { SecurityData } from "../security/access";

const state = vi.hoisted(() => ({ d: null as any }));
vi.mock("../db", () => ({ db: async () => state.d }));
vi.mock("../services/calendars", () => ({
  orgToday: async () => "2026-12-17",
}));
import { safetyRouter } from "./safety";
import { JHA_TEMPLATES } from "@shared/safety";

const url = process.env.POSTING_TEST_MYSQL;

/** Someone on job 1 with the given privileges there (and nothing anywhere else). */
function person(userId: number, privs: string[]): SecurityData {
  return {
    userId,
    isAdmin: false,
    accessType: "full",
    roles: new Map([
      [
        60,
        {
          id: 60,
          key: "r",
          privileges: new Map(privs.map(p => [p, "grant"])),
        },
      ],
    ]) as SecurityData["roles"],
    assignments: [{ roleId: 60, scopeType: "project", scopeId: 1 }],
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    projectWorkspace: new Map([[1, 1]]),
    autoRoleIds: { pm: null, assignee: null },
  } as unknown as SecurityData;
}
const FOREMAN = person(9, ["project.view", "dailyreport.create"]);
const PM = person(7, [
  "project.view",
  "dailyreport.create",
  "dailyreport.approve",
]);
const HAND = person(5, ["project.view"]);

(url ? describe : describe.skip)(
  "JHAs, toolbox talks and certifications",
  () => {
    const name = `keystone_safety_test_${Date.now()}`;
    let admin: Pool, pool: Pool;
    const as = (s: SecurityData) =>
      safetyRouter.createCaller({
        user: {
          id: s.userId,
          name: "x",
          isActive: true,
          accessType: "full",
          role: "user",
        },
        req: {},
        sec: Promise.resolve(s),
      } as any);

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
    }, 120_000);
    afterAll(async () => {
      await pool?.end();
      if (admin) {
        await admin.query(`DROP DATABASE ${name}`);
        await admin.end();
      }
    });
    beforeEach(async () => {
      await pool.query("SET FOREIGN_KEY_CHECKS=0");
      for (const t of [
        "safety_form_signatures",
        "safety_forms",
        "certifications",
        "daily_report_crew",
        "daily_reports",
        "users",
        "projects",
      ])
        await pool.query(`DELETE FROM ${t}`);
      await pool.query("SET FOREIGN_KEY_CHECKS=1");
      await pool.query(
        `INSERT INTO users(id,openId,name,isActive) VALUES
        (5,'u5','Tyler Briggs',1),(6,'u6','Mike Salas',1),(7,'u7','Pat Manager',1),(9,'u9','Ray Foreman',1)`
      );
      await pool.query(
        "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(1,1,'26-101','Mesquite Ridge','active')"
      );
      await pool.query(
        "INSERT INTO daily_reports(id,projectId,reportDate,status) VALUES(1,1,'2026-12-15','approved')"
      );
      await pool.query(
        "INSERT INTO daily_report_crew(reportId,userId,stHours,otHours) VALUES(1,5,8,0),(1,6,8,0)"
      );
    });

    const jha = (over: Record<string, unknown> = {}) => {
      const t = JHA_TEMPLATES[0];
      return {
        projectId: 1,
        kind: "jha" as const,
        formDate: "2026-12-17",
        title: t.title,
        steps: t.steps,
        ppe: t.ppe,
        permits: t.permits,
        ...over,
      };
    };

    it("a foreman writes a JHA, signs the crew in and marks it done; a done form is locked", async () => {
      const f = as(FOREMAN);
      const { id } = await f.forms.save(jha());
      await f.forms.sign({ formId: id, userId: 5 });
      await f.forms.sign({ formId: id, userId: 5 }); // twice is once
      await f.forms.sign({ formId: id, name: "Sam Ortiz", company: "GC" });
      const got = await f.forms.get({ id });
      expect(got.signatures.map(s => s.name)).toEqual([
        "Tyler Briggs",
        "Sam Ortiz",
      ]);
      expect(got.recentCrew.sort()).toEqual([5, 6]);
      expect(got.problems).toEqual([]);
      await f.forms.complete({ id });
      await expect(f.forms.save(jha({ id, title: "Changed" }))).rejects.toThrow(
        /locked/
      );
      await expect(f.forms.sign({ formId: id, userId: 6 })).rejects.toThrow(
        /locked/
      );
      // Reopening takes daily report approval.
      await expect(f.forms.reopen({ id })).rejects.toThrow(
        /dailyreport.approve/
      );
      await as(PM).forms.reopen({ id });
      expect((await f.forms.get({ id })).form.status).toBe("draft");
    });

    it("a JHA without controls or a crew cannot be marked done", async () => {
      const f = as(FOREMAN);
      const { id } = await f.forms.save(
        jha({
          steps: [{ step: "Set columns", hazards: "Tip-over", controls: "" }],
        })
      );
      await f.forms.sign({ formId: id, userId: 6 });
      await expect(f.forms.complete({ id })).rejects.toThrow(
        "Step 1 has no controls."
      );
      const ok = await f.forms.save(jha());
      await expect(f.forms.complete({ id: ok.id })).rejects.toThrow(
        /Sign the crew in/
      );
    });

    it("copies an earlier form without its sign-in", async () => {
      const f = as(FOREMAN);
      const { id } = await f.forms.save(jha({ formDate: "2026-12-16" }));
      await f.forms.sign({ formId: id, userId: 5 });
      const copy = await f.forms.copy({ id });
      const got = await f.forms.get({ id: copy.id });
      expect(got.form).toMatchObject({
        formDate: "2026-12-17",
        title: JHA_TEMPLATES[0].title,
        status: "draft",
      });
      expect(got.signatures).toEqual([]);
    });

    it("someone who can only view the job cannot write or sign", async () => {
      const { id } = await as(FOREMAN).forms.save(jha());
      await expect(as(HAND).forms.save(jha())).rejects.toThrow(
        /dailyreport.create/
      );
      await expect(
        as(HAND).forms.sign({ formId: id, userId: 5 })
      ).rejects.toThrow(/dailyreport.create/);
      expect((await as(HAND).forms.list({ projectId: 1 })).forms).toHaveLength(
        1
      );
    });

    it("expired cards show at sign-in; the foreman records cards, a hand sees only their own", async () => {
      const f = as(FOREMAN);
      await f.certs.save({
        userId: 5,
        kind: "rigger",
        expiresOn: "2026-12-10",
        name: "",
        number: "",
        issuer: "",
        issuedOn: null,
      });
      await f.certs.save({
        userId: 6,
        kind: "signal_person",
        expiresOn: "2027-01-05",
        name: "",
        number: "",
        issuer: "",
        issuedOn: null,
      });
      await f.certs.save({
        userId: 6,
        kind: "osha30",
        expiresOn: null,
        name: "",
        number: "",
        issuer: "",
        issuedOn: null,
      });
      await expect(
        f.certs.save({
          userId: 6,
          kind: "other",
          expiresOn: null,
          name: "",
          number: "",
          issuer: "",
          issuedOn: null,
        })
      ).rejects.toThrow(/Name the certification/);
      const exp = await f.certs.expiring();
      expect(exp.map(c => [c.userName, c.status])).toEqual([
        ["Mike Salas", "expiring"],
        ["Tyler Briggs", "expired"],
      ]);
      const { id } = await f.forms.save(jha());
      await f.forms.sign({ formId: id, userId: 5 });
      const got = await f.forms.get({ id });
      expect(got.signatures[0].expired).toEqual([
        { label: "Qualified rigger", expiresOn: "2026-12-10" },
      ]);
      const mine = await as(HAND).certs.list();
      expect(mine.canEdit).toBe(false);
      expect(mine.certs.map(c => c.userId)).toEqual([5]);
      await expect(
        as(HAND).certs.save({
          userId: 5,
          kind: "osha10",
          expiresOn: null,
          name: "",
          number: "",
          issuer: "",
          issuedOn: null,
        })
      ).rejects.toThrow(/recorded by/);
    });
  }
);
