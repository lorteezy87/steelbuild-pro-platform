import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import * as schema from "../../drizzle/schema";
import {
  assertExportSize,
  csvCell,
  EXPORT_GROUPS,
  exportPaging,
  ExportSizeError,
  makeCsv,
  makeManifest,
  MAX_EXPORT_BYTES,
  MAX_TOTAL_ROWS,
  selectExportColumns,
  USER_EXPORT_COLUMNS,
  UTF8_BOM,
} from "./dataExport";
describe("CSV export", () => {
  it("quotes commas, quotes, CR and line feeds per RFC 4180", () => {
    expect(csvCell('Steel, "West"')).toBe('"Steel, ""West"""');
    expect(csvCell("a\nb")).toBe('"a\nb"');
    expect(csvCell("a\rb")).toBe('"a\rb"');
    expect(csvCell("simple")).toBe("simple");
  });
  it.each(["=SUM(A1:A2)", "+123", "-123", "@SUM(A1)", "\t=1", "\r=1"])(
    "guards dangerous string %j",
    value => {
      const cell = csvCell(value);
      expect(cell.replace(/^"|"$/g, "").startsWith("'")).toBe(true);
    }
  );
  it("does not modify actual numeric cells", () => {
    expect(csvCell(-123)).toBe("-123");
    expect(csvCell(123.45)).toBe("123.45");
    expect(csvCell(0)).toBe("0");
    expect(csvCell("-123")).toBe("'-123");
  });
  it("preserves non-formula strings and Unicode", () => {
    expect(csvCell("Crane — Café")).toBe("Crane — Café");
    expect(csvCell("2026-11-07")).toBe("2026-11-07");
  });
  it("uses one UTF-8 Excel BOM, CRLF rows, and deterministic selected columns", () => {
    const csv = makeCsv(
      [{ notes: "hello, world", id: 3, ignored: "secret" }],
      ["id", "notes"]
    );
    expect(csv).toBe(`${UTF8_BOM}id,notes\r\n3,"hello, world"\r\n`);
    expect(Buffer.from(csv).subarray(0, 3).toString("hex")).toBe("efbbbf");
    expect(csv).not.toContain("ignored");
    expect(csv).not.toContain("secret");
  });
  it("exports a header even for empty tables", () =>
    expect(makeCsv([], ["id", "name"])).toBe(`${UTF8_BOM}id,name\r\n`));
  it("serializes null, booleans, dates and JSON", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(new Date("2026-11-07T23:42:00Z"))).toBe(
      "2026-11-07T23:42:00.000Z"
    );
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvCell([1, 2])).toBe('"[1,2]"');
  });
  it("does not emit non-finite numbers", () => {
    expect(csvCell(NaN)).toBe("");
    expect(csvCell(Infinity)).toBe("");
  });
});
describe("column selection and manifest", () => {
  it("restricts users to the eight approved directory fields", () => {
    expect(
      selectExportColumns(
        Object.keys(getTableColumns(schema.users)),
        USER_EXPORT_COLUMNS
      )
    ).toEqual([
      "id",
      "name",
      "email",
      "title",
      "phone",
      "accessType",
      "role",
      "isActive",
    ]);
  });
  it("blocks secrets even if accidentally added to an allowlist", () => {
    const keys = [
      "id",
      "name",
      "passwordHash",
      "localCredentials",
      "apiTokenHash",
      "webhookSecret",
      "sessionData",
      "oauthId",
      "openId",
      "loginMethod",
      "password_hash",
      "access_token",
    ];
    expect(selectExportColumns(keys, keys)).toEqual(["id", "name"]);
  });
  it("ignores unapproved and unavailable columns", () =>
    expect(
      selectExportColumns(["id", "name", "email", "costRate"], ["id", "phone"])
    ).toEqual(["id"]));
  it("pages every group by a real key column, with small pages for model JSON", () => {
    for (const group of EXPORT_GROUPS) {
      const { orderKey, pageSize } = exportPaging(group);
      expect(
        Object.keys(getTableColumns(schema[group.table])),
        group.name
      ).toContain(orderKey);
      expect(group.columns as readonly string[], group.name).toContain(
        orderKey
      );
      expect(pageSize).toBeGreaterThan(0);
    }
    expect(
      exportPaging(EXPORT_GROUPS.find(g => g.name === "model_jobs")!)
    ).toEqual({ orderKey: "projectId", pageSize: 5 });
    expect(
      exportPaging(EXPORT_GROUPS.find(g => g.table === "projects")!)
    ).toEqual({ orderKey: "id", pageSize: 500 });
  });

  it("verifies every production group against the real schema without accessing a DB", () => {
    for (const group of EXPORT_GROUPS)
      expect(
        selectExportColumns(
          Object.keys(getTableColumns(schema[group.table])),
          group.columns
        ),
        group.name
      ).toEqual(group.columns);
  });
  it("never selects authentication or integration tables", () => {
    expect(
      EXPORT_GROUPS.some(group =>
        /token|secret|session|credential|webhook/i.test(group.table)
      )
    ).toBe(false);
    expect(
      EXPORT_GROUPS.find(group => group.name === "users")?.columns
    ).toEqual(USER_EXPORT_COLUMNS);
    expect(
      EXPORT_GROUPS.find(group => group.name === "drawing_revisions")?.columns
    ).not.toContain("fileKey");
    expect(
      EXPORT_GROUPS.find(group => group.name === "baselines_summary")?.columns
    ).not.toContain("taskData");
  });
  it("captures timestamp, safe actor identity, commit and row counts", () => {
    const actor = {
      id: 9,
      name: "Admin",
      email: "admin@example.test",
      passwordHash: "do-not-export",
    };
    const counts = { jobs: 2, equipment_bookings: 4 };
    const manifest = makeManifest(
      new Date("2026-11-08T00:00:00Z"),
      actor,
      counts,
      "abc123"
    );
    expect(manifest.generatedAt).toBe("2026-11-08T00:00:00.000Z");
    expect(manifest.generatedBy).toEqual({
      id: 9,
      name: "Admin",
      email: "admin@example.test",
    });
    expect(manifest.gitCommit).toBe("abc123");
    expect(manifest.tables).toEqual(counts);
    counts.jobs = 99;
    expect(manifest.tables.jobs).toBe(2);
    expect(JSON.stringify(manifest)).not.toContain("do-not-export");
  });
  it("represents unavailable commit metadata explicitly", () =>
    expect(
      makeManifest(new Date(0), { id: 1, name: null, email: null }, {})
        .gitCommit
    ).toBeNull());
  it("enforces byte and total-row limits", () => {
    expect(() =>
      assertExportSize(MAX_EXPORT_BYTES, MAX_TOTAL_ROWS)
    ).not.toThrow();
    expect(() => assertExportSize(MAX_EXPORT_BYTES + 1)).toThrow(
      ExportSizeError
    );
    expect(() => assertExportSize(0, MAX_TOTAL_ROWS + 1)).toThrow(
      ExportSizeError
    );
  });
});

describe("export transaction SQL", () => {
  it("renders START TRANSACTION statements the managed TiDB/MySQL database accepts (no READ ONLY)", async () => {
    const { MySqlDialect } = await import("drizzle-orm/mysql-core");
    const { MySqlSession } = await import("drizzle-orm/mysql-core/session");
    const { EXPORT_TRANSACTION } = await import("./dataExport");
    const dialect = new MySqlDialect();
    const start = (
      MySqlSession.prototype as unknown as {
        getStartTransactionSQL(c: object): unknown;
      }
    ).getStartTransactionSQL(EXPORT_TRANSACTION);
    const set = (
      MySqlSession.prototype as unknown as {
        getSetTransactionSQL(c: object): unknown;
      }
    ).getSetTransactionSQL(EXPORT_TRANSACTION);
    expect(dialect.sqlToQuery(start as never).sql).toBe(
      "start transaction with consistent snapshot"
    );
    expect(dialect.sqlToQuery(start as never).sql).not.toMatch(/read only/i);
    expect(dialect.sqlToQuery(set as never).sql).toBe(
      "set transaction isolation level repeatable read"
    );
  });
});
