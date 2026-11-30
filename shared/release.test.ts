import { describe, expect, it } from "vitest";
import {
  RELEASE_GATE_KEYS,
  defaultGates,
  openGates,
  readGates,
  recordProblems,
  releaseLabel,
  releaseResult,
  zReleaseInput,
  type ReleaseRecord,
} from "./release";

const record = (over: Partial<ReleaseRecord> = {}): ReleaseRecord => ({
  gates: defaultGates(),
  reviewDate: "2026-12-01",
  blockerOwner: null,
  nextAction: null,
  actionDue: null,
  released: false,
  releasedBy: null,
  releaseDate: null,
  reference: null,
  ...over,
});
const allReady = () =>
  Object.fromEntries(RELEASE_GATE_KEYS.map(k => [k, "ready"])) as ReturnType<
    typeof defaultGates
  >;

describe("release readiness", () => {
  it("has the nine gates and starts with every one open", () => {
    expect(RELEASE_GATE_KEYS).toHaveLength(9);
    expect(openGates(defaultGates())).toHaveLength(9);
  });

  it("counts only Not ready as open; Not required does not hold a release", () => {
    const gates = {
      ...allReady(),
      survey: "not_required",
      crane: "not_ready",
    } as const;
    expect(openGates(gates)).toEqual(["crane"]);
  });

  it("works out the result: released, blocked, or ready for release", () => {
    expect(releaseResult(record())).toBe("blocked");
    expect(releaseResult(record({ gates: allReady() }))).toBe("ready");
    expect(releaseResult(record({ gates: allReady(), released: true }))).toBe(
      "released"
    );
    // A signed-off record reads Released even if a gate was reopened; the record check flags it.
    expect(releaseResult(record({ released: true }))).toBe("released");
  });

  it("flags each record problem", () => {
    const today = "2026-12-01";
    expect(recordProblems(record({ gates: allReady() }), today)).toEqual([]);
    expect(recordProblems(record(), today)).toEqual([
      "Blocked with no next action",
    ]);
    expect(
      recordProblems(record({ nextAction: "Chase the embed survey" }), today)
    ).toEqual([]);
    expect(
      recordProblems(
        record({ nextAction: "Chase", actionDue: "2026-11-30" }),
        today
      )
    ).toEqual(["Action is past due"]);
    expect(
      recordProblems(record({ nextAction: "Chase", actionDue: today }), today)
    ).toEqual([]);
    expect(
      recordProblems(
        record({
          gates: { ...allReady(), steel: "not_ready" },
          released: true,
        }),
        today
      )
    ).toEqual([
      "Released with 1 gate still open",
      "Released with no name",
      "Released with no date",
    ]);
    expect(
      recordProblems(
        record({
          gates: allReady(),
          released: true,
          releasedBy: "N. Lortz",
          releaseDate: today,
          actionDue: "2026-01-01",
        }),
        today
      )
    ).toEqual([]);
    expect(recordProblems(record({ gates: allReady() }), today, false)).toEqual(
      ["The sequence no longer exists"]
    );
  });

  it("reads stored gates safely: anything unknown is not ready", () => {
    expect(readGates(null)).toEqual(defaultGates());
    expect(
      readGates({ drawings: "ready", steel: "yes", extra: "ready" })
    ).toEqual({
      ...defaultGates(),
      drawings: "ready",
    });
  });

  it("accepts what a person may type and tidies blanks", () => {
    const parsed = zReleaseInput.parse({
      gates: allReady(),
      reviewDate: "2026-12-01",
      blockerOwner: "  ",
      nextAction: " Call the GC ",
      actionDue: null,
      reference: "",
    });
    expect(parsed.blockerOwner).toBeNull();
    expect(parsed.nextAction).toBe("Call the GC");
    expect(parsed.reference).toBeNull();
    expect(() =>
      zReleaseInput.parse({
        ...parsed,
        gates: { ...allReady(), steel: "maybe" },
      })
    ).toThrow();
    expect(() =>
      zReleaseInput.parse({ ...parsed, actionDue: "12/01/26" })
    ).toThrow();
  });

  it("labels records", () => {
    expect(releaseLabel(7)).toBe("RDY-0007");
    expect(releaseLabel(12345)).toBe("RDY-12345");
  });
});
