import { describe, expect, it } from "vitest";
import {
  draftKey,
  encodeDraft,
  decodeDraft,
  assertDraftBase,
  reportDraftBase,
} from "./localDraft";
const scope = {
  origin: "https://pilot.example",
  userId: 1,
  projectId: 2,
  reportId: 3,
};
const payload = {
  head: {
    reportDate: "2026-11-09",
    foremanId: 1,
    weather: "",
    temperature: "",
    workPerformed: "Work",
    safetyNotes: "",
    delayNotes: "",
  },
  crew: [],
  equipment: [],
  progress: [],
};
describe("explicit daily draft recovery", () => {
  it("detects changed child rows even when report timestamps are identical", () => {
    const base = {
      report: { updatedAt: "2026-11-09T00:00:00Z" },
      crew: [],
      equipment: [],
      progress: [{ tons: 1 }],
    };
    expect(reportDraftBase(base)).not.toBe(
      reportDraftBase({ ...base, progress: [{ tons: 2 }] })
    );
  });
  it("round trips unsent fields and captures base version", () => {
    expect(
      decodeDraft(encodeDraft(scope, "base", payload), scope).payload
    ).toEqual(payload);
  });
  it("isolates user, origin, job and report identities", () => {
    for (const changed of [
      { ...scope, userId: 9 },
      { ...scope, origin: "https://other.example" },
      { ...scope, projectId: 4 },
      { ...scope, reportId: null },
    ]) {
      expect(draftKey(changed)).not.toBe(draftKey(scope));
      expect(() =>
        decodeDraft(encodeDraft(scope, "base", payload), changed)
      ).toThrow();
    }
  });
  it("rejects corrupt, unsupported or oversized storage", () => {
    expect(() => decodeDraft("bad json", scope)).toThrow();
    expect(() => decodeDraft(JSON.stringify({ version: 9 }), scope)).toThrow();
    expect(() =>
      encodeDraft(scope, "base", {
        ...payload,
        head: { ...payload.head, workPerformed: "x".repeat(1_100_000) },
      })
    ).toThrow();
  });
  it("refuses stale restore without destroying the recovery data", () => {
    const raw = encodeDraft(scope, "old", payload);
    expect(() => assertDraftBase(decodeDraft(raw, scope), "new")).toThrow(
      "changed"
    );
    expect(decodeDraft(raw, scope).payload.head.workPerformed).toBe("Work");
    expect(() => assertDraftBase(decodeDraft(raw, scope), "old")).not.toThrow();
  });
});
