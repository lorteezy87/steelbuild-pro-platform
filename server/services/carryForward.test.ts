import { describe, expect, it } from "vitest";
import { carriedStage, CARRIED_NOTE_PREFIX } from "./modelHistory";
import { workspaceActionSchema } from "../../shared/workspace";

describe("carried-forward milestones", () => {
  it("keep the original field date and say so", () => {
    const a = carriedStage("erected", "2026-11-09", "2026-11-10");
    expect(workspaceActionSchema.parse(a)).toMatchObject({
      kind: "stage",
      stage: "erected",
      done: true,
      date: "2026-11-09",
    });
    expect(a.note).toBe(
      "Carried forward from the previous version (originally recorded 2026-11-09)."
    );
    expect(a.note.startsWith(CARRIED_NOTE_PREFIX)).toBe(true);
  });
  it("fall back to the carry date only when no original exists, and say that too", () => {
    const a = carriedStage("delivered", undefined, "2026-11-10");
    expect(a).toMatchObject({ date: "2026-11-10" });
    expect(a.note).toMatch(/original date not found/);
  });
  it("legacy carry-forward copies are recognized as copies, not originals", () => {
    expect(
      "Carried forward from the previous drawing version (originally recorded earlier).".startsWith(
        CARRIED_NOTE_PREFIX
      )
    ).toBe(true);
  });
});
