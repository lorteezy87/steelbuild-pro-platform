import { afterEach, describe, expect, it, vi } from "vitest";
import {
  offlineReaderEnabled,
  parseOfflineResults,
} from "./offlineDrawingReader";
const fields = (values: string[], confidence = 0.9) =>
  values.map(text => ({ text, confidence }));
afterEach(() => vi.unstubAllEnvs());
describe("offline title-block interpretation", () => {
  it("extracts sheet, multiline title, revision, date and description", () => {
    expect(
      parseOfflineResults(
        fields([
          "SHEET NO. S-201",
          "DRAWING TITLE\nROOF FRAMING PLAN",
          "0 09/10/2026 INITIAL ISSUE\n2 11/07/2026 REVISED BEAM",
        ]),
        ["", "", ""]
      )
    ).toMatchObject({
      sheet: "S-201",
      title: "ROOF FRAMING PLAN",
      rev: 2,
      revDate: "2026-11-07",
      revDesc: "REVISED BEAM",
      reader: "ocr",
    });
  });
  it("preserves exact PDF text when OCR disagrees", () => {
    expect(
      parseOfflineResults(fields(["S-20I", "WRONG", "REV 8"]), [
        "S-201",
        "ROOF FRAMING PLAN",
        "REV 2",
      ])
    ).toMatchObject({ sheet: "S-201", title: "ROOF FRAMING PLAN", rev: 2 });
  });
  it("leaves blank and unreadable fields empty instead of inventing revision zero", () => {
    expect(
      parseOfflineResults(fields(["", "", ""], 0), ["", "", ""])
    ).toMatchObject({
      sheet: "",
      title: "",
      rev: null,
      revDate: "",
      revDesc: "",
      confidence: 0,
    });
  });
  it("uses numeric issued revisions ahead of lettered review rounds", () => {
    expect(
      parseOfflineResults(
        fields([
          "S-3",
          "FRAMING",
          "A 01/02/2026 REVIEW\nB 02/03/2026 REVIEW\n0 03/04/2026 IFC",
        ]),
        ["", "", ""]
      )
    ).toMatchObject({
      rev: 0,
      letter: "",
      revDate: "2026-03-04",
      revDesc: "IFC",
    });
  });
  it("preserves lettered revision provenance", () => {
    expect(
      parseOfflineResults(fields(["S-3", "FRAMING", "B 11/07/2026 REVIEW"]), [
        "",
        "",
        "",
      ])
    ).toMatchObject({ rev: 2, letter: "B", revDate: "2026-11-07" });
  });
  it("rejects impossible dates", () => {
    expect(
      parseOfflineResults(fields(["S-3", "FRAMING", "1 02/30/2026 REVIEW"]), [
        "",
        "",
        "",
      ]).revDate
    ).toBe("");
  });
  it("does not claim high confidence when one field is unreadable", () => {
    expect(
      parseOfflineResults(fields(["S-201", "FRAMING", ""]), ["", "", ""])
        .confidence
    ).toBe(0);
  });
  it("always uses offline mode for the local app even with cloud credentials present", () => {
    vi.stubEnv("LOCAL_MODE", "true");
    vi.stubEnv("MANUS_API_KEY", "irrelevant");
    expect(offlineReaderEnabled()).toBe(true);
  });
});
