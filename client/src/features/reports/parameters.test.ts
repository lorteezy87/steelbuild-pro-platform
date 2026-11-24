import { describe, expect, it } from "vitest";
import {
  paramsFromSearch,
  paramsQuery,
  runParametersReady,
  templateKeyFromSearch,
} from "./parameters";

describe("report deep link parameters", () => {
  it("round-trips job and inclusive date parameters without timezone shifts", () => {
    const p = { projectIds: [1, 2], from: "2026-11-01", to: "2026-11-07" };
    expect(paramsFromSearch(paramsQuery(p))).toEqual(p);
    expect(paramsQuery({})).toBe("");
  });
  it("ignores invalid jobs and invalid calendar dates, deduplicating jobs", () => {
    expect(
      paramsFromSearch("?jobs=-1,2,2,NaN,1.5&from=2026-02-30&to=oops")
    ).toEqual({ projectIds: [2] });
  });
  it("URL parameters satisfy prompts, including all-jobs/all-dates explicit run intent", () => {
    const config = { params: { askJob: true, askRange: true } };
    expect(
      runParametersReady(config, "?jobs=3&from=2026-11-01&to=2026-11-07")
    ).toBe(true);
    expect(runParametersReady(config, "?ran=1")).toBe(true);
    expect(runParametersReady(config, "?from=2026-11-01")).toBe(true);
    expect(runParametersReady(config, "?view=1")).toBe(false);
    expect(runParametersReady(config, "?run=crew-hours-cost")).toBe(false);
    expect(runParametersReady({}, "")).toBe(true);
  });
  it("invalid or reversed linked ranges do not auto-run a prompted report", () => {
    const config = { params: { askRange: true } };
    expect(
      runParametersReady(config, "?from=2026-11-07&to=2026-11-01&ran=1")
    ).toBe(false);
    expect(runParametersReady(config, "?from=2026-02-30&ran=1")).toBe(false);
    expect(runParametersReady(config, "?jobs=invalid&ran=1")).toBe(false);
  });
  it("reproduces current and previous template run-once URLs", () => {
    expect(templateKeyFromSearch("?run=crew-hours-cost&jobs=1&ran=1")).toBe(
      "crew-hours-cost"
    );
    expect(templateKeyFromSearch("?template=bid-pipeline")).toBe(
      "bid-pipeline"
    );
    expect(templateKeyFromSearch("")).toBeNull();
  });
});
