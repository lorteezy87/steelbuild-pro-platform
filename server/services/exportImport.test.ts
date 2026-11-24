import { describe, expect, it } from "vitest";
import {
  convertCell,
  customValue,
  parseCsv,
  readCsvObjects,
  unguard,
} from "./exportImport";

const col = (over: Partial<Parameters<typeof convertCell>[1]> = {}) => ({
  name: "c",
  dataType: "varchar",
  columnType: "varchar(255)",
  nullable: true,
  hasDefault: false,
  extra: "",
  ...over,
});

describe("export CSV parsing", () => {
  it("handles BOM, quoted commas, escaped quotes and embedded newlines", () => {
    const text =
      '﻿id,name,notes\r\n1,"Stair #1, L4","He said ""ok""\nline 2"\r\n2,Plain,\r\n';
    expect(parseCsv(text)).toEqual([
      ["id", "name", "notes"],
      ["1", "Stair #1, L4", 'He said "ok"\nline 2'],
      ["2", "Plain", ""],
    ]);
    expect(readCsvObjects(text)[0]).toEqual({
      id: "1",
      name: "Stair #1, L4",
      notes: 'He said "ok"\nline 2',
    });
  });

  it("removes only the export's formula guard apostrophe", () => {
    expect(unguard("'=SUM(A1)")).toBe("=SUM(A1)");
    expect(unguard("'-5 ft")).toBe("-5 ft");
    expect(unguard("'quoted'")).toBe("'quoted'");
    expect(unguard("O'Brien")).toBe("O'Brien");
  });
});

describe("cell conversion", () => {
  it("maps blanks by nullability and defaults", () => {
    expect(convertCell("", col())).toBeNull();
    expect(
      convertCell("", col({ nullable: false, hasDefault: true }))
    ).toBeUndefined();
    expect(convertCell("", col({ nullable: false }))).toBe("");
    expect(
      convertCell(
        "",
        col({ nullable: false, dataType: "int", columnType: "int" })
      )
    ).toBeUndefined();
  });

  it("converts booleans, timestamps and dates", () => {
    expect(
      convertCell(
        "true",
        col({ dataType: "tinyint", columnType: "tinyint(1)" })
      )
    ).toBe(1);
    expect(
      convertCell(
        "false",
        col({ dataType: "tinyint", columnType: "tinyint(1)" })
      )
    ).toBe(0);
    expect(
      convertCell(
        "2026-11-06T06:23:56.000Z",
        col({ dataType: "timestamp", columnType: "timestamp" })
      )
    ).toBe("2026-11-06 06:23:56.000");
    expect(
      convertCell("2026-11-06", col({ dataType: "date", columnType: "date" }))
    ).toBe("2026-11-06");
    expect(() =>
      convertCell(
        "not-a-date",
        col({ dataType: "datetime", columnType: "datetime" })
      )
    ).toThrow(/Invalid date/);
  });
});

describe("workflow custom field values", () => {
  const def = (fieldType: string) => ({
    id: 1,
    entityType: "app:delay",
    key: "k",
    fieldType,
  });
  it("coerces by field type like the app does", () => {
    expect(customValue("7", def("number"))).toEqual({
      value: 7,
      numValue: 7,
      textValue: "7",
    });
    expect(customValue("7978.5", def("currency"))).toEqual({
      value: 7978.5,
      numValue: 7978.5,
      textValue: "7978.5",
    });
    expect(customValue("true", def("boolean"))?.value).toBe(true);
    expect(customValue('["a","b"]', def("multiselect"))).toEqual({
      value: ["a", "b"],
      numValue: null,
      textValue: "a,b",
    });
    expect(customValue("2026-11-06", def("date"))?.value).toBe("2026-11-06");
    expect(customValue("", def("text"))).toBeNull();
  });
});
