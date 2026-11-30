import type { Connection, RowDataPacket } from "mysql2/promise";
import { RELATIONS, type Relation } from "./relations";

const ident = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new Error(`Not a plain table or column name: ${name}`);
  return `\`${name}\``;
};

/** Rows whose link points at nothing. Values are bound; names are checked and quoted. */
export function orphanQuery(r: Relation, sample = 0) {
  const where = [
    `c.${ident(r.column)} IS NOT NULL`,
    `p.${ident(r.parentColumn ?? "id")} IS NULL`,
  ];
  const params: (string | number)[] = [];
  if (r.when) {
    where.push(`c.${ident(r.when.column)} = ?`);
    params.push(r.when.equals);
  }
  const from = `FROM ${ident(r.table)} c LEFT JOIN ${ident(r.parent)} p ON p.${ident(r.parentColumn ?? "id")} = c.${ident(r.column)} WHERE ${where.join(" AND ")}`;
  return sample
    ? {
        sql: `SELECT DISTINCT c.${ident(r.column)} AS missing ${from} ORDER BY missing LIMIT ${Math.floor(sample)}`,
        params,
      }
    : { sql: `SELECT COUNT(*) AS n ${from}`, params };
}

export type OrphanFinding = {
  link: string;
  parent: string;
  orphans: number;
  /** A few of the ids that are pointed at and do not exist. */
  missing: (string | number)[];
  /** The column cannot be empty, so these rows cannot simply have the link cleared. */
  required: boolean;
};

export type OrphanReport = {
  checked: number;
  /** Links not checked because a table or column is not in this database (older schema). */
  skipped: string[];
  findings: OrphanFinding[];
};

/**
 * Read-only. Counts, for every link in RELATIONS, the rows pointing at a row that is not there.
 * Run it before adding foreign keys: a key cannot be added while its link has orphans.
 */
export async function findOrphans(
  connection: Pick<Connection, "query">,
  relations: Relation[] = RELATIONS
): Promise<OrphanReport> {
  const [columns] = await connection.query<RowDataPacket[]>(
    "SELECT TABLE_NAME AS t, COLUMN_NAME AS c, IS_NULLABLE AS nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()"
  );
  const nullable = new Map(
    columns.map(row => [`${row.t}.${row.c}`, row.nullable === "YES"])
  );
  const report: OrphanReport = { checked: 0, skipped: [], findings: [] };
  for (const r of relations) {
    const link = `${r.table}.${r.column}${r.when ? ` (${r.when.column}=${r.when.equals})` : ""}`;
    if (
      !nullable.has(`${r.table}.${r.column}`) ||
      !nullable.has(`${r.parent}.${r.parentColumn ?? "id"}`) ||
      (r.when && !nullable.has(`${r.table}.${r.when.column}`))
    ) {
      report.skipped.push(link);
      continue;
    }
    report.checked++;
    const count = orphanQuery(r);
    const [rows] = await connection.query<RowDataPacket[]>(
      count.sql,
      count.params
    );
    const orphans = Number(rows[0]?.n ?? 0);
    if (!orphans) continue;
    const some = orphanQuery(r, 5);
    const [missing] = await connection.query<RowDataPacket[]>(
      some.sql,
      some.params
    );
    report.findings.push({
      link,
      parent: r.parent,
      orphans,
      missing: missing.map(row => row.missing),
      required: nullable.get(`${r.table}.${r.column}`) === false,
    });
  }
  return report;
}
