import { describe, expect, it } from "vitest";
import {
  MAX_FINDINGS,
  draftBlocker,
  matchesSheet,
  normalizeFindings,
  rfiFromFinding,
  reviewSummaryText,
} from "./drawingReview";

const raw = (over: Record<string, unknown> = {}) => ({
  severity: "major",
  category: "member",
  title: "Grid C/3-4 beam size: W21x44 on S-201 vs W24 in 5/S-501",
  description: "S-201 calls W21x44; detail 5/S-501 is drawn for a W24.",
  locations: [
    { sheet: "s 201", where: "Grid C / 3-4" },
    { sheet: "S-501", where: "Detail 5" },
  ],
  evidence: "W21X44 … W24",
  confidence: "high",
  recommendation: "Hold the piece; RFI the EOR.",
  rfi: {
    subject: "Grid C/3-4 beam size conflict S-201 vs 5/S-501",
    toParty: "eor",
    reference: "S-201 grid C/3-4; 5/S-501",
    question: "Which size governs?",
    proposedSolution: "We propose W24 per 5/S-501. Please confirm or advise.",
    impact: "Holds sequence 2 erection.",
    costImpact: "TBD",
  },
  ...over,
});

describe("drawing review findings from the model", () => {
  it("keeps well-formed findings, uses the register's sheet spelling and normalises enums", () => {
    const [f] = normalizeFindings([raw()], ["S-201", "S-501"]);
    expect(f.locations.map(l => l.sheet)).toEqual(["S-201", "S-501"]);
    expect(f.rfi?.toParty).toBe("EOR");
    expect(f.rfi?.costImpact).toBe("tbd");
    expect(f).toMatchObject({ id: 1, status: "open", rfiItemId: null });
  });

  it("drops findings that cite no sheet that was read, and anything malformed", () => {
    const out = normalizeFindings(
      [
        raw({ locations: [{ sheet: "A-101" }] }),
        raw({ title: "" }),
        null,
        "text",
        raw({ locations: "S-201" }),
        raw(),
      ],
      ["S-201"]
    );
    expect(out).toHaveLength(1);
    expect(normalizeFindings("not a list", ["S-201"])).toEqual([]);
  });

  it("falls back on unknown values instead of trusting them", () => {
    const [f] = normalizeFindings(
      [
        raw({
          severity: "apocalyptic",
          category: "x",
          confidence: 9,
          rfi: { ...raw().rfi, toParty: "Owner", reference: "" },
        }),
      ],
      ["S-201"]
    );
    expect(f.severity).toBe("minor");
    expect(f.category).toBe("other");
    expect(f.confidence).toBe("medium");
    expect(f.rfi?.toParty).toBe("EOR");
    expect(f.rfi?.reference).toBe("S-201 (Grid C / 3-4); S-501 (Detail 5)");
  });

  it("drops an RFI without a question, sorts by severity and caps the count", () => {
    const out = normalizeFindings(
      [
        raw({ severity: "minor", rfi: { subject: "x" } }),
        raw({ severity: "critical" }),
      ],
      ["S-201"]
    );
    expect(out.map(f => [f.id, f.severity])).toEqual([
      [1, "critical"],
      [2, "minor"],
    ]);
    expect(out[1].rfi).toBeNull();
    expect(
      normalizeFindings(
        Array.from({ length: 60 }, () => raw()),
        ["S-201"]
      )
    ).toHaveLength(MAX_FINDINGS);
  });

  it("clips long strings", () => {
    const [f] = normalizeFindings(
      [raw({ title: "T".repeat(900), evidence: "E".repeat(9000) })],
      ["S-201"]
    );
    expect(f.title).toHaveLength(200);
    expect(f.evidence).toHaveLength(1500);
  });
});

describe("turning a finding into an RFI draft", () => {
  const [f] = normalizeFindings([raw()], ["S-201", "S-501"]);

  it("says why a finding cannot be drafted", () => {
    expect(draftBlocker(f)).toBeNull();
    expect(draftBlocker({ ...f, rfi: null })).toMatch(/no RFI/);
    expect(draftBlocker({ ...f, status: "dismissed" })).toBe("dismissed");
    expect(
      draftBlocker({ ...f, status: "drafted", rfiLabel: "RFI-004" })
    ).toMatch(/RFI-004/);
  });

  it("fills the RFI log fields with sheet references and marks it for PM review", () => {
    const r = rfiFromFinding(f, { id: 7, createdAt: "2026-12-03T20:00:00Z" });
    expect(r.title).toBe("Grid C/3-4 beam size conflict S-201 vs 5/S-501");
    expect(r.fields.reference).toBe("S-201 grid C/3-4; 5/S-501");
    expect(r.fields.to_party).toBe("EOR");
    expect(r.fields.question).toContain('From the drawings: "W21X44 … W24"');
    expect(r.fields.attachments_ref).toContain("S-201");
    expect(r.description).toContain("drawing review #7 (2026-12-03)");
    expect(r.description).toContain("PM to verify");
  });

  it("summarises and matches findings by sheet", () => {
    expect(matchesSheet(f, "s501")).toBe(true);
    expect(matchesSheet(f, "S-502")).toBe(false);
    expect(reviewSummaryText([f])).toBe(
      "1. 🟠 Grid C/3-4 beam size: W21x44 on S-201 vs W24 in 5/S-501 — S-201 Grid C / 3-4; S-501 Detail 5 [RFI]"
    );
  });
});
