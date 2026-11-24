import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import {
  drawingRevisions,
  drawingSheets,
  documents,
  modelImportElements,
  modelImports,
  modelJobs,
  modelReads,
  projects,
  users,
  modelWorkspacePieces,
} from "../drizzle/schema";
import { defaultImportTransform } from "../shared/modelImport";

// An intentionally small in-memory SQL adapter: no mysql connection or real database writes.
type Row = Record<string, any>;
type Combined = Record<string, Row>;
const dialect = new MySqlDialect();
const tableName = (table: any) => getTableName(table);
export const guid = (n: number) => String(n).padStart(22, "0");
export function storedImport(id = 10, patch: Row = {}) {
  return {
    id,
    projectId: 1,
    name: `Import ${id}`,
    format: "ifc",
    fileName: "frame.ifc",
    fileKey: `projects/1/model-imports/${id}.ifc`,
    sizeBytes: 100,
    sha256: "a".repeat(64),
    status: "processing",
    elementCount: 0,
    meta: null,
    transform: defaultImportTransform(),
    visible: true,
    version: 1,
    isDeleted: false,
    errorMessage: null,
    createdBy: 1,
    updatedBy: 1,
    createdAt: new Date(
      `2026-11-${String(((id - 1) % 28) + 1).padStart(2, "0")}T00:00:00Z`
    ),
    updatedAt: new Date(),
    ...patch,
  };
}
export function storedElement(id = 100, patch: Row = {}) {
  return {
    id,
    importId: 10,
    projectId: 1,
    guid: guid(id),
    ifcType: "IFCBEAM",
    name: "Beam",
    pieceMark: "B1",
    profile: "W12X26",
    material: "A992",
    lengthFt: 10,
    weightLb: 260,
    storey: "Roof",
    cx: 1,
    cy: 2,
    cz: 3,
    ...patch,
  };
}
export class ImportFixture {
  rows = new Map<string, Row[]>();
  audit: {
    operation: string;
    table: string;
    locked?: boolean;
    sql?: string;
    params?: unknown[];
  }[] = [];
  countOverride: number | undefined;
  onProjectLock?: () => void;
  private queue = Promise.resolve();
  private id = 1000;
  constructor() {
    this.seed(projects, [{ id: 1 }, { id: 2 }]);
    this.seed(users, [{ id: 1, name: "Fixture user" }]);
    this.seed(modelImports, [storedImport()]);
    for (const table of [
      modelImportElements,
      modelJobs,
      modelReads,
      drawingSheets,
      drawingRevisions,
      documents,
    ])
      this.seed(table, []);
  }
  seed(table: any, rows: Row[]) {
    this.rows.set(tableName(table), structuredClone(rows));
  }
  all(table: any) {
    return this.rows.get(tableName(table)) ?? [];
  }
  private matches(row: Combined, where?: SQL): boolean {
    if (!where) return true;
    const query = dialect.sqlToQuery(where);
    let pi = 0;
    const atom =
      /`([^`]+)`\.`([^`]+)`\s*(=\s*`([^`]+)`\.`([^`]+)`|[=>]\s*\?|in\s*\((?:\s*\?\s*,?)+\))/g;
    for (const m of query.sql.matchAll(atom)) {
      const left = row[m[1]]?.[m[2]];
      if (m[4]) {
        if (left !== row[m[4]]?.[m[5]]) return false;
        continue;
      }
      const count = (m[3].match(/\?/g) ?? []).length;
      const values = query.params.slice(pi, pi + count);
      pi += count;
      if (m[3].startsWith(">")) {
        if (!(left > values[0]!)) return false;
      } else if (!values.includes(left)) return false;
    }
    return true;
  }
  connection(): any {
    const f = this;
    return {
      select(fields?: Row) {
        let table: any,
          where: SQL | undefined,
          locked = false,
          limit: number | undefined;
        const joins: { table: any; where: SQL; left: boolean }[] = [],
          orders: any[] = [];
        const q: any = {
          from(t: any) {
            table = t;
            return q;
          },
          where(w: SQL) {
            where = w;
            return q;
          },
          innerJoin(t: any, w: SQL) {
            joins.push({ table: t, where: w, left: false });
            return q;
          },
          leftJoin(t: any, w: SQL) {
            joins.push({ table: t, where: w, left: true });
            return q;
          },
          orderBy(...columns: any[]) {
            orders.push(...columns);
            return q;
          },
          limit(n: number) {
            limit = n;
            return q;
          },
          for() {
            locked = true;
            return q;
          },
          then(resolve: any, reject: any) {
            return Promise.resolve()
              .then(() => {
                const query = where && dialect.sqlToQuery(where);
                f.audit.push({
                  operation: "select",
                  table: tableName(table),
                  locked,
                  sql: query?.sql,
                  params: query?.params,
                });
                if (table === projects && locked) {
                  const hook = f.onProjectLock;
                  f.onProjectLock = undefined;
                  hook?.();
                }
                let rows: Combined[] = f
                  .all(table)
                  .map(row => ({ [tableName(table)]: row }));
                for (const join of joins)
                  rows = rows.flatMap(row => {
                    const found = f
                      .all(join.table)
                      .map(r => ({ ...row, [tableName(join.table)]: r }))
                      .filter(r => f.matches(r, join.where));
                    return found.length || !join.left
                      ? found
                      : [{ ...row, [tableName(join.table)]: {} }];
                  });
                rows = rows.filter(row => f.matches(row, where));
                const order = orders.map(column => {
                  if (column.table)
                    return {
                      table: tableName(column.table),
                      name: column.name,
                      desc: false,
                    };
                  const text = dialect.sqlToQuery(column).sql,
                    match = /`([^`]+)`\.`([^`]+)`/.exec(text)!;
                  return {
                    table: match[1],
                    name: match[2],
                    desc: /desc$/i.test(text),
                  };
                });
                rows.sort((a, b) => {
                  for (const o of order) {
                    const av = a[o.table]?.[o.name],
                      bv = b[o.table]?.[o.name];
                    if (av < bv) return o.desc ? 1 : -1;
                    if (av > bv) return o.desc ? -1 : 1;
                  }
                  return 0;
                });
                if (fields?.n)
                  return [
                    {
                      n:
                        table === modelImportElements &&
                        f.countOverride !== undefined
                          ? f.countOverride
                          : rows.length,
                    },
                  ];
                if (limit !== undefined) rows = rows.slice(0, limit);
                const result = rows.map(row => {
                  if (!fields) return row[tableName(table)];
                  return Object.fromEntries(
                    Object.entries(fields).map(([key, col]) => {
                      if (col.table)
                        return [
                          key,
                          row[tableName(col.table)]?.[col.name] ?? null,
                        ];
                      return [key, row[tableName(col)]];
                    })
                  );
                });
                return structuredClone(result);
              })
              .then(resolve, reject);
          },
        };
        return q;
      },
      insert(table: any) {
        return {
          values(raw: Row | Row[]) {
            let ran = false;
            const ids: { id: number }[] = [];
            const execute = (upsert = false) => {
              if (!ran)
                for (const value of Array.isArray(raw) ? raw : [raw]) {
                  const duplicate =
                    table === modelImportElements
                      ? f
                          .all(table)
                          .find(
                            r =>
                              r.importId === value.importId &&
                              r.guid === value.guid
                          )
                      : table === modelWorkspacePieces
                        ? f
                            .all(table)
                            .find(
                              r =>
                                r.projectId === value.projectId &&
                                r.pieceKey === value.pieceKey
                            )
                        : undefined;
                  if (duplicate && upsert) Object.assign(duplicate, value);
                  else {
                    const row = {
                      id: ++f.id,
                      ...(table === modelImports ? storedImport(f.id) : {}),
                      ...structuredClone(value),
                    };
                    f.rows.set(tableName(table), [...f.all(table), row]);
                    ids.push({ id: row.id });
                  }
                }
              ran = true;
              f.audit.push({ operation: "insert", table: tableName(table) });
              return ids;
            };
            return {
              $returningId: async () => execute(),
              onDuplicateKeyUpdate: async () => execute(true),
              then: (resolve: any, reject: any) =>
                Promise.resolve()
                  .then(() => execute())
                  .then(resolve, reject),
            };
          },
        };
      },
      update(table: any) {
        return {
          set(patch: Row) {
            return {
              async where(where: SQL) {
                f.audit.push({ operation: "update", table: tableName(table) });
                let affectedRows = 0;
                for (const row of f.all(table))
                  if (f.matches({ [tableName(table)]: row }, where)) {
                    Object.assign(row, structuredClone(patch));
                    affectedRows++;
                  }
                return [{ affectedRows }];
              },
            };
          },
        };
      },
      async transaction(callback: (tx: any) => Promise<any>) {
        const beforeQueue = f.queue;
        let release!: () => void;
        f.queue = new Promise<void>(resolve => {
          release = resolve;
        });
        await beforeQueue;
        const snapshot = structuredClone(f.rows);
        try {
          return await callback(f.connection());
        } catch (error) {
          f.rows = snapshot;
          throw error;
        } finally {
          release();
        }
      },
    };
  }
}

describe("import test fixture isolation", () => {
  it("contains only in-memory fixture rows", () => {
    const f = new ImportFixture();
    expect(f.all(modelImports)).toHaveLength(1);
    expect(f.all(modelImports)[0].fileKey).toMatch(/^projects\/1\//);
  });
});
