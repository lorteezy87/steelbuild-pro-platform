import { describe, expect, it } from "vitest";
import { ROLE_PRESETS } from "../server/bootstrap/presets";
import { ACCESS_TYPE_CAPS } from "./domain";
import { SHEET_ACTIONS, isReleaseAction, type SheetAction } from "./drawings";

describe("drawing release is an office step", () => {
  it("approving a sheet and releasing a hold need drawing.release; submit, revise and hold do not", () => {
    const release = (Object.keys(SHEET_ACTIONS) as SheetAction[]).filter(
      isReleaseAction
    );
    expect(release.sort()).toEqual(["approve", "release"]);
  });

  it("the Foreman preset can upload drawings but not release them", () => {
    const foreman = ROLE_PRESETS.find(r => r.key === "foreman")!;
    expect(foreman.grant).toContain("document.upload");
    expect(foreman.grant).not.toContain("drawing.release");
  });

  it("the PM, superintendent and operations presets keep release", () => {
    for (const key of ["project_manager", "superintendent", "operations"])
      expect(ROLE_PRESETS.find(r => r.key === key)!.grant).toContain(
        "drawing.release"
      );
  });

  it("a free field seat can never release drawings, whatever its roles", () => {
    expect(ACCESS_TYPE_CAPS.team_member).not.toContain("drawing.release");
    expect(ACCESS_TYPE_CAPS.app_only).not.toContain("drawing.release");
  });
});
