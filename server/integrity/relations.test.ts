import { MySqlTable, getTableConfig } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import * as schema from "../../drizzle/schema";
import { orphanQuery } from "./orphans";
import { NOT_CHECKED, RELATIONS } from "./relations";

const tables = new Map(
  Object.values(schema)
    .filter((t): t is MySqlTable => t instanceof MySqlTable)
    .map(t => {
      const config = getTableConfig(t);
      return [config.name, new Set(config.columns.map(c => c.name))] as const;
    })
);

describe("table links", () => {
  it("only names tables and columns that exist in the schema", () => {
    for (const r of RELATIONS) {
      expect(tables.get(r.table)?.has(r.column), `${r.table}.${r.column}`).toBe(
        true
      );
      expect(
        tables.get(r.parent)?.has(r.parentColumn ?? "id"),
        `${r.parent} for ${r.table}.${r.column}`
      ).toBe(true);
      if (r.when)
        expect(
          tables.get(r.table)?.has(r.when.column),
          `${r.table}.${r.when.column}`
        ).toBe(true);
    }
  });

  it("accounts for every id-style column: linked, or listed with the reason it is not", () => {
    const linked = new Set(RELATIONS.map(r => `${r.table}.${r.column}`));
    const unaccounted: string[] = [];
    for (const [table, columns] of tables)
      for (const column of columns) {
        if (!/Id$/.test(column)) continue;
        const key = `${table}.${column}`;
        if (!linked.has(key) && !(key in NOT_CHECKED)) unaccounted.push(key);
      }
    // A new column that points at another table belongs in RELATIONS (server/integrity/relations.ts).
    expect(unaccounted).toEqual([]);
    for (const key of Object.keys(NOT_CHECKED)) {
      const [table, column] = key.split(".");
      expect(tables.get(table)?.has(column), key).toBe(true);
      expect(linked.has(key), `${key} is on both lists`).toBe(false);
    }
  });

  it("has every foreign key in the schema on the list of links", () => {
    const listed = new Set(
      RELATIONS.map(r => `${r.table}.${r.column}>${r.parent}`)
    );
    const declared: string[] = [];
    for (const table of Object.values(schema)) {
      if (!(table instanceof MySqlTable)) continue;
      const config = getTableConfig(table);
      for (const key of config.foreignKeys) {
        const ref = key.reference();
        declared.push(
          `${config.name}.${ref.columns[0].name}>${getTableConfig(ref.foreignTable).name}`
        );
      }
    }
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter(key => !listed.has(key))).toEqual([]);
  });

  it("lists no link twice", () => {
    const keys = RELATIONS.map(
      r => `${r.table}.${r.column}>${r.parent}|${r.when?.equals ?? ""}`
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("builds a read-only query with names quoted and values bound", () => {
    expect(
      orphanQuery({ table: "tasks", column: "projectId", parent: "projects" })
    ).toEqual({
      sql: "SELECT COUNT(*) AS n FROM `tasks` c LEFT JOIN `projects` p ON p.`id` = c.`projectId` WHERE c.`projectId` IS NOT NULL AND p.`id` IS NULL",
      params: [],
    });
    const typed = orphanQuery(
      {
        table: "role_assignments",
        column: "scopeId",
        parent: "projects",
        when: { column: "scopeType", equals: "project" },
      },
      5
    );
    expect(typed.sql).toMatch(/^SELECT DISTINCT c\.`scopeId` AS missing FROM/);
    expect(typed.sql).toMatch(/c\.`scopeType` = \? ORDER BY missing LIMIT 5$/);
    expect(typed.params).toEqual(["project"]);
    expect(() =>
      orphanQuery({ table: "tasks; DROP", column: "x", parent: "projects" })
    ).toThrow(/Not a plain/);
  });
});
