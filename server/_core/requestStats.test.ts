import { beforeEach, describe, expect, it } from "vitest";
import {
  bandOf,
  drainRequestStats,
  percentile,
  recordRequest,
  restoreRequestStats,
  startRequestStatsFlush,
  summarizeTraffic,
  WINDOW_MS,
  type StatRow,
} from "./requestStats";

const t0 = Math.floor(Date.UTC(2026, 10, 30, 8, 2) / WINDOW_MS) * WINDOW_MS;

describe("request numbers", () => {
  beforeEach(() => void drainRequestStats());

  it("puts a response time in the band whose upper edge covers it", () => {
    expect([1, 50, 51, 500, 5000, 5001].map(bandOf)).toEqual([
      0, 0, 1, 3, 6, 7,
    ]);
  });

  it("counts by company and five-minute window, and tells failures from refusals", () => {
    recordRequest("fmsteel", 200, 40, t0 + 1000);
    recordRequest("fmsteel", 500, 900, t0 + 2000);
    recordRequest("fmsteel", 403, 10, t0 + 3000);
    recordRequest("fmsteel", 499, 10, t0 + 4000);
    recordRequest("fmsteel", 200, 40, t0 + WINDOW_MS);
    recordRequest(undefined, 200, 5, t0);
    const rows = drainRequestStats();
    expect(rows).toHaveLength(3);
    const first = rows.find(
      r => r.company === "fmsteel" && r.windowStart === t0
    )!;
    expect(first).toMatchObject({
      requests: 4,
      errors: 1,
      refused: 1,
      msTotal: 960,
    });
    expect(first.bands).toEqual([3, 0, 0, 0, 1, 0, 0, 0]);
    expect(rows.some(r => r.company === "(platform)")).toBe(true);
    expect(drainRequestStats()).toEqual([]);
  });

  it("reads percentiles off the bands", () => {
    expect(percentile([0, 0, 0, 0, 0, 0, 0, 0], 0.95)).toBe("-");
    expect(percentile([90, 5, 5, 0, 0, 0, 0, 0], 0.5)).toBe("50");
    expect(percentile([90, 5, 5, 0, 0, 0, 0, 0], 0.95)).toBe("100");
    expect(percentile([0, 0, 0, 0, 0, 0, 0, 3], 0.95)).toBe("5000+");
  });

  it("summarizes each company, a total, and the worst window", () => {
    const row = (
      company: string,
      windowStart: number,
      requests: number,
      errors: number
    ): StatRow => ({
      windowStart,
      company,
      requests,
      errors,
      refused: 0,
      msTotal: requests * 100,
      bands: [0, requests, 0, 0, 0, 0, 0, 0],
    });
    const lines = summarizeTraffic([
      row("a", t0, 100, 0),
      row("a", t0 + WINDOW_MS, 50, 5),
      row("b", t0, 10, 0),
    ]);
    expect(lines.map(l => l.company)).toEqual(["a", "b", "ALL"]);
    expect(lines[0]).toMatchObject({
      requests: 150,
      errors: 5,
      "error %": "3.33",
      "avg ms": 100,
      "p95 ms": "100",
    });
    expect(lines[0]["worst 5 min"]).toContain("5 of 50 failed");
    expect(lines[1]["worst 5 min"]).toBe("none failed");
    expect(lines[2].requests).toBe(160);
  });

  it("keeps the counts when a save fails and sends them with the next one", async () => {
    const saved: StatRow[][] = [];
    const logs: string[] = [];
    let fail = true;
    const flusher = startRequestStatsFlush(
      async rows => {
        if (fail) throw new Error("database away");
        saved.push(rows);
      },
      { everyMs: 3_600_000, log: line => logs.push(line) }
    );
    recordRequest("fmsteel", 200, 10, t0);
    await flusher.flush();
    recordRequest("fmsteel", 500, 10, t0);
    await flusher.flush();
    expect(saved).toEqual([]);
    expect(logs).toHaveLength(1);
    fail = false;
    await flusher.flush();
    flusher.stop();
    expect(saved).toHaveLength(1);
    expect(saved[0][0]).toMatchObject({ requests: 2, errors: 1 });
    expect(drainRequestStats()).toEqual([]);
  });

  it("merges restored rows into anything counted since", () => {
    recordRequest("fmsteel", 200, 10, t0);
    const taken = drainRequestStats();
    recordRequest("fmsteel", 200, 10, t0);
    restoreRequestStats(taken);
    expect(drainRequestStats()[0].requests).toBe(2);
  });
});
