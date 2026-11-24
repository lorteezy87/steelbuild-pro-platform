import { describe, expect, it } from "vitest";
import type { ReportResult } from "./aggregation";
import {
  capSnapshot,
  SNAPSHOT_BYTE_CAP,
  SNAPSHOT_COLUMN_CAP,
  SNAPSHOT_ROW_CAP,
} from "./snapshot";

const result = (extra: Partial<ReportResult> = {}): ReportResult => ({
  output: "table",
  columns: [{ key: "name", label: "Name", type: "text" }],
  rows: [{ id: 1, name: "A" }],
  totalRows: 1,
  truncated: false,
  ...extra,
});
describe("stored report snapshot caps", () => {
  it("keeps ordinary snapshots intact and retains prior truncation", () => {
    const original = result();
    expect(capSnapshot(original)).toEqual(original);
    expect(original.truncated).toBe(false);
    expect(capSnapshot(result({ truncated: true })).truncated).toBe(true);
  });
  it("caps table and grouped rows and records matching count independently", () => {
    const capped = capSnapshot(
      result({
        rows: Array.from({ length: 2100 }, (_, i) => ({ name: `R${i}` })),
        groups: Array.from({ length: 2100 }, (_, i) => ({
          key: String(i),
          label: String(i),
          count: 1,
          totals: {},
        })),
        totalRows: 2100,
      })
    );
    expect(capped.rows).toHaveLength(SNAPSHOT_ROW_CAP);
    expect(capped.groups).toHaveLength(SNAPSHOT_ROW_CAP);
    expect(capped.totalRows).toBe(2100);
    expect(capped.truncated).toBe(true);
  });
  it("caps chart and stacked rows plus series width", () => {
    const capped = capSnapshot(
      result({
        rows: [],
        series: Array.from({ length: 2100 }, (_, i) => ({
          label: `R${i}`,
          value: i,
        })),
        stacked: {
          keys: Array.from({ length: 110 }, (_, i) => ({
            key: `s${i}`,
            label: `C${i}`,
          })),
          rows: Array.from({ length: 2100 }, () => ({
            label: "A",
            s0: 1,
            s109: 9,
            total: 10,
          })),
        },
      })
    );
    expect(capped.series).toHaveLength(SNAPSHOT_ROW_CAP);
    expect(capped.stacked?.rows).toHaveLength(SNAPSHOT_ROW_CAP);
    expect(capped.stacked?.keys).toHaveLength(SNAPSHOT_COLUMN_CAP);
    expect(capped.stacked?.rows[0]).toEqual({ label: "A", s0: 1, total: 10 });
    expect(capped.truncated).toBe(true);
  });
  it("keeps pivot row totals when width is capped", () => {
    const capped = capSnapshot(
      result({
        output: "pivot",
        columns: [
          { key: "label", label: "Job", type: "text" },
          ...Array.from({ length: 105 }, (_, i) => ({
            key: `s${i}`,
            label: `C${i}`,
            type: "number" as const,
          })),
          { key: "total", label: "Total", type: "number" },
        ],
        rows: [{ label: "A", s0: 1, s104: 8, total: 9 }],
      })
    );
    expect(capped.columns).toHaveLength(SNAPSHOT_COLUMN_CAP);
    expect(capped.columns.at(-1)?.key).toBe("total");
    expect(capped.rows[0]).toEqual({ label: "A", s0: 1, total: 9 });
    expect(capped.truncated).toBe(true);
  });
  it("bounds UTF-8 JSON bytes, not just row counts or character counts", () => {
    const original = result({
      rows: Array.from({ length: 2000 }, () => ({ name: "鋼".repeat(3000) })),
      totalRows: 2000,
    });
    const capped = capSnapshot(original);
    expect(
      Buffer.byteLength(JSON.stringify(capped), "utf8")
    ).toBeLessThanOrEqual(SNAPSHOT_BYTE_CAP);
    expect(capped.rows.length).toBeLessThan(2000);
    expect(capped.totalRows).toBe(2000);
    expect(capped.truncated).toBe(true);
    expect(original.rows).toHaveLength(2000);
  });
  it("drops oversized individual records and metadata rather than producing unbounded snapshots", () => {
    const capped = capSnapshot(
      result({ rows: [{ name: "x".repeat(SNAPSHOT_BYTE_CAP + 1) }] })
    );
    expect(capped.rows).toEqual([]);
    expect(capped.truncated).toBe(true);
    const metadata = capSnapshot(
      result({
        columns: [
          {
            key: "name",
            label: "x".repeat(SNAPSHOT_BYTE_CAP + 1),
            type: "text",
          },
        ],
        rows: [],
      })
    );
    expect(
      Buffer.byteLength(JSON.stringify(metadata), "utf8")
    ).toBeLessThanOrEqual(SNAPSHOT_BYTE_CAP);
    expect(metadata.truncated).toBe(true);
  });
});
