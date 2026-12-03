/**
 * Drawing review by the assistant (F16): the shape of a finding, the limits of one review, and the rules that turn a
 * finding into an RFI draft. Pure; shared by the server and the screen, tested in shared/drawingReview.test.ts.
 *
 * The model's answer is untrusted input: `normalizeFindings` keeps only well-formed fields, clips every string and
 * drops findings that name no sheet, so nothing it returns reaches the database or the RFI log unchecked.
 */

/** Sheets per review. Each sheet is sent as its own one-page PDF; 20 keeps a review under about 60 cents. */
export const MAX_REVIEW_SHEETS = 20;
export const MAX_FINDINGS = 40;

export const REVIEW_SEVERITIES = [
  "critical",
  "major",
  "minor",
  "note",
] as const;
export type ReviewSeverity = (typeof REVIEW_SEVERITIES)[number];
export const SEVERITY_LABEL: Record<ReviewSeverity, string> = {
  critical: "Critical",
  major: "Major",
  minor: "Minor",
  note: "Note",
};
/** The app's severity marks (🔴 stop-work or money at risk, 🟠 this week, 🟡 watch, ⚪ note). */
export const SEVERITY_MARK: Record<ReviewSeverity, string> = {
  critical: "🔴",
  major: "🟠",
  minor: "🟡",
  note: "⚪",
};

export const REVIEW_CATEGORIES = {
  dimension: "Dimension / grid",
  elevation: "Elevation / top of steel",
  member: "Member size / mark",
  connection: "Connection / bolts / welds",
  embed: "Embeds / anchor bolts / bearing",
  missing: "Missing or unclear information",
  reference: "Callout / reference",
  revision: "Revision / title block",
  erection: "Erection / stability / sequence",
  coordination: "Other trades / scope",
  other: "Other",
} as const;
export type ReviewCategory = keyof typeof REVIEW_CATEGORIES;

export const REVIEW_STAGES = {
  unknown: "Not stated (treat as issued for construction)",
  approval: "For approval (OFA / BFA)",
  fabrication: "For fabrication / IFC",
  erection: "Erection drawings (field set)",
  contract: "Contract drawings (structural / architectural)",
} as const;
export type ReviewStage = keyof typeof REVIEW_STAGES;

export const RFI_PARTIES = [
  "EOR",
  "GC",
  "Architect",
  "Detailer",
  "Fabricator",
] as const;
export type RfiParty = (typeof RFI_PARTIES)[number];

export type FindingLocation = {
  sheet: string;
  /** Detail / section callout, grid, elevation or member mark on that sheet. */
  where: string | null;
};

export type RfiDraft = {
  subject: string;
  toParty: RfiParty;
  reference: string;
  question: string;
  proposedSolution: string | null;
  impact: string | null;
  costImpact: "yes" | "no" | "tbd";
};

export type FindingStatus = "open" | "dismissed" | "drafted";

export type ReviewFinding = {
  id: number;
  severity: ReviewSeverity;
  category: ReviewCategory;
  title: string;
  description: string;
  locations: FindingLocation[];
  /** Text quoted from the sheets, so the PM can find it. */
  evidence: string | null;
  confidence: "high" | "medium" | "low";
  /** What FM Steel should do next (internal). */
  recommendation: string | null;
  /** An RFI is warranted: only the design team / GC can answer it. */
  rfi: RfiDraft | null;
  /** An open RFI on the job that already asks this, by its label (RFI-007). */
  duplicateOf: string | null;
  status: FindingStatus;
  rfiItemId: number | null;
  rfiLabel: string | null;
};

export type ReviewedSheet = {
  sheetId: number;
  sheetNumber: string;
  title: string | null;
  revision: number | null;
  /** visual = the page itself was sent (linework + text); text = text layer only; skipped = not read. */
  mode: "visual" | "text" | "skipped";
  note: string | null;
};

const clip = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+\n/g, "\n").trim();
  return s ? s.slice(0, max) : null;
};
const pick = <T extends string>(
  v: unknown,
  allowed: readonly T[],
  fallback: T
): T =>
  typeof v === "string" &&
  (allowed as readonly string[]).includes(v.toLowerCase())
    ? (v.toLowerCase() as T)
    : fallback;

/** A sheet number as the register compares them: case, spaces and dash style ignored. */
export const sheetKey = (s: string) =>
  s.toLowerCase().replace(/[\s\-–—_.]/g, "");

function normalizeRfi(v: unknown, fallbackRef: string): RfiDraft | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const question = clip(r.question, 4000);
  const subject = clip(r.subject, 200);
  if (!question || !subject) return null;
  const party = RFI_PARTIES.find(
    p =>
      p.toLowerCase() ===
      String(r.toParty ?? "")
        .trim()
        .toLowerCase()
  );
  return {
    subject,
    toParty: party ?? "EOR",
    reference: clip(r.reference, 250) ?? fallbackRef,
    question,
    proposedSolution: clip(r.proposedSolution, 3000),
    impact: clip(r.impact, 1500),
    costImpact: pick(r.costImpact, ["yes", "no", "tbd"] as const, "tbd"),
  };
}

/**
 * The model's findings, checked. `sheetNumbers` are the sheets actually sent: a finding must cite at least one of
 * them (a finding about a sheet nobody read is dropped), though it may also name other sheets it saw referenced.
 */
export function normalizeFindings(
  raw: unknown,
  sheetNumbers: string[]
): ReviewFinding[] {
  const list = Array.isArray(raw) ? raw : [];
  const known = new Map(sheetNumbers.map(s => [sheetKey(s), s]));
  const out: ReviewFinding[] = [];
  for (const item of list) {
    if (out.length >= MAX_FINDINGS) break;
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const title = clip(f.title, 200);
    const description = clip(f.description, 4000);
    if (!title || !description) continue;
    const locations: FindingLocation[] = (
      Array.isArray(f.locations) ? f.locations : []
    )
      .slice(0, 8)
      .flatMap(l => {
        if (!l || typeof l !== "object") return [];
        const sheet = clip((l as Record<string, unknown>).sheet, 64);
        if (!sheet) return [];
        return [
          {
            // Use the register's spelling when the model wrote it differently.
            sheet: known.get(sheetKey(sheet)) ?? sheet,
            where: clip((l as Record<string, unknown>).where, 200),
          },
        ];
      });
    if (!locations.some(l => known.has(sheetKey(l.sheet)))) continue;
    const fallbackRef = locations
      .map(l => (l.where ? `${l.sheet} (${l.where})` : l.sheet))
      .join("; ")
      .slice(0, 250);
    out.push({
      id: out.length + 1,
      severity: pick(f.severity, REVIEW_SEVERITIES, "minor"),
      category: pick(
        f.category,
        Object.keys(REVIEW_CATEGORIES) as ReviewCategory[],
        "other"
      ),
      title,
      description,
      locations,
      evidence: clip(f.evidence, 1500),
      confidence: pick(
        f.confidence,
        ["high", "medium", "low"] as const,
        "medium"
      ),
      recommendation: clip(f.recommendation, 1500),
      rfi: normalizeRfi(f.rfi, fallbackRef),
      duplicateOf: clip(f.duplicateOf, 40),
      status: "open",
      rfiItemId: null,
      rfiLabel: null,
    });
  }
  const rank = (s: ReviewSeverity) => REVIEW_SEVERITIES.indexOf(s);
  return out
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.id - b.id)
    .map((f, i) => ({ ...f, id: i + 1 }));
}

/** Why a finding cannot become an RFI draft now, or null when it can. */
export function draftBlocker(f: ReviewFinding): string | null {
  if (f.status === "drafted")
    return `already drafted as ${f.rfiLabel ?? "an RFI"}`;
  if (f.status === "dismissed") return "dismissed";
  if (!f.rfi) return "no RFI suggested (internal action only)";
  return null;
}

/** The RFI as it is written to the log: title, description and the RFI app's fields. */
export function rfiFromFinding(
  f: ReviewFinding,
  review: { id: number; createdAt: string | Date }
) {
  const rfi = f.rfi!;
  const when = new Date(review.createdAt).toISOString().slice(0, 10);
  const sheets = f.locations.map(l =>
    l.where ? `${l.sheet} – ${l.where}` : l.sheet
  );
  const question = [
    rfi.question,
    f.evidence ? `\nFrom the drawings: "${f.evidence}"` : "",
  ].join("");
  return {
    title: rfi.subject.slice(0, 255),
    description: [
      `Drafted by the assistant from drawing review #${review.id} (${when}), finding ${f.id}: ${SEVERITY_LABEL[f.severity]}, ${REVIEW_CATEGORIES[f.category]}, ${f.confidence} confidence.`,
      `Sheets: ${sheets.join("; ")}.`,
      rfi.impact ? `Impact: ${rfi.impact}` : "",
      "PM to verify against the sheets, attach a marked-up excerpt, and set the required response date before submitting.",
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 20000),
    fields: {
      to_party: rfi.toParty,
      reference: rfi.reference,
      question,
      proposed_solution: rfi.proposedSolution,
      affected_area: rfi.impact ? rfi.impact.slice(0, 250) : null,
      cost_impact: rfi.costImpact,
      attachments_ref: `Drawing review #${review.id}, finding ${f.id}: attach marked-up ${f.locations[0]?.sheet ?? "sheet"}`,
    } as Record<string, unknown>,
  };
}

/** Plain text of one review for the copy button and the assistant's lookup. */
export function reviewSummaryText(findings: ReviewFinding[]) {
  return findings
    .map(
      f =>
        `${f.id}. ${SEVERITY_MARK[f.severity]} ${f.title} — ${f.locations
          .map(l => (l.where ? `${l.sheet} ${l.where}` : l.sheet))
          .join(
            "; "
          )}${f.rfi ? " [RFI]" : ""}${f.rfiLabel ? ` → ${f.rfiLabel}` : ""}${f.status === "dismissed" ? " (dismissed)" : ""}`
    )
    .join("\n");
}

/** A finding that names this sheet (register spelling rules). */
export const matchesSheet = (f: ReviewFinding, sheet: string) =>
  f.locations.some(l => sheetKey(l.sheet) === sheetKey(sheet));
