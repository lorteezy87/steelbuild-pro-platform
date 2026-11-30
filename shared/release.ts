import { z } from "zod";

/**
 * Release readiness: the go/no-go checklist for a sequence before a crew starts on it.
 *
 * One record per sequence. Nine gates are each set by hand to Ready, Not ready or Not required.
 * Nothing here is pulled in from other parts of the job: the person releasing the work is saying
 * they checked. The record then works out how many gates are open, the result, and what is wrong
 * with the record itself.
 *
 * This is separate from schedule readiness (shared/readiness.ts), which holds a task's start date
 * until a drawing, material, fabrication or site record is complete.
 */
export const RELEASE_GATES = {
  drawings: "Approved drawings",
  survey: "Survey / embeds",
  steel: "Steel on site",
  access: "Access / laydown",
  cranePad: "Crane pad / ground",
  crane: "Crane & rigging",
  liftPlan: "Lift / safety plan",
  crew: "Crew & tools",
  eor: "EOR / RFI direction",
} as const;
export type ReleaseGate = keyof typeof RELEASE_GATES;
/** Three-letter tags for the compact gate strip in a table row. */
export const RELEASE_GATE_SHORT: Record<ReleaseGate, string> = {
  drawings: "DWG",
  survey: "SRV",
  steel: "STL",
  access: "ACC",
  cranePad: "PAD",
  crane: "CRN",
  liftPlan: "LFT",
  crew: "CRW",
  eor: "EOR",
};
export const RELEASE_GATE_KEYS = Object.keys(RELEASE_GATES) as ReleaseGate[];

export const GATE_STATES = {
  ready: "Ready",
  not_ready: "Not ready",
  not_required: "Not required",
} as const;
export type GateState = keyof typeof GATE_STATES;
export const GATE_STATE_KEYS = Object.keys(GATE_STATES) as GateState[];

export type ReleaseGates = Record<ReleaseGate, GateState>;

/** A new record starts with every gate open: nothing is assumed ready. */
export const defaultGates = (): ReleaseGates =>
  Object.fromEntries(
    RELEASE_GATE_KEYS.map(key => [key, "not_ready"])
  ) as ReleaseGates;

export const zGateState = z.enum(["ready", "not_ready", "not_required"]);
export const zReleaseGates = z.object(
  Object.fromEntries(RELEASE_GATE_KEYS.map(key => [key, zGateState])) as Record<
    ReleaseGate,
    typeof zGateState
  >
);

/** Stored gates read back safely: a missing or unknown value counts as not ready. */
export function readGates(raw: unknown): ReleaseGates {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const gates = defaultGates();
  for (const key of RELEASE_GATE_KEYS) {
    const value = source[key];
    if (value === "ready" || value === "not_required") gates[key] = value;
  }
  return gates;
}

/** The gates still marked Not ready. */
export const openGates = (gates: ReleaseGates): ReleaseGate[] =>
  RELEASE_GATE_KEYS.filter(key => gates[key] === "not_ready");

export const RELEASE_RESULTS = {
  released: "Released",
  blocked: "Blocked",
  ready: "Ready for release",
} as const;
export type ReleaseResult = keyof typeof RELEASE_RESULTS;

export type ReleaseRecord = {
  gates: ReleaseGates;
  reviewDate: string | null;
  blockerOwner: string | null;
  nextAction: string | null;
  actionDue: string | null;
  released: boolean;
  releasedBy: string | null;
  releaseDate: string | null;
  reference: string | null;
};

/** Released if signed off; otherwise blocked while any gate is open, ready for release when none is. */
export function releaseResult(
  record: Pick<ReleaseRecord, "gates" | "released">
): ReleaseResult {
  if (record.released) return "released";
  return openGates(record.gates).length ? "blocked" : "ready";
}

/**
 * What is wrong with the record itself, in plain words. `today` is the report date (the company's
 * current day). `sequenceExists` is false when the sequence the record was made for has been deleted.
 */
export function recordProblems(
  record: ReleaseRecord,
  today: string,
  sequenceExists = true
): string[] {
  const problems: string[] = [];
  const open = openGates(record.gates).length;
  if (!sequenceExists) problems.push("The sequence no longer exists");
  if (record.released && open)
    problems.push(
      `Released with ${open} gate${open === 1 ? "" : "s"} still open`
    );
  if (record.released && !record.releasedBy?.trim())
    problems.push("Released with no name");
  if (record.released && !record.releaseDate)
    problems.push("Released with no date");
  if (!record.released && open && !record.nextAction?.trim())
    problems.push("Blocked with no next action");
  if (!record.released && record.actionDue && record.actionDue < today)
    problems.push("Action is past due");
  return problems;
}

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform(value => value || null);
const zDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();

/** What a person may type on a record. Release itself is a separate, deliberate step. */
export const zReleaseInput = z.object({
  gates: zReleaseGates,
  reviewDate: zDay,
  blockerOwner: text(120),
  nextAction: text(500),
  actionDue: zDay,
  reference: text(200),
});
export type ReleaseInput = z.infer<typeof zReleaseInput>;

/** The readiness ID shown to people: stable, short, and unique within a company. */
export const releaseLabel = (id: number) =>
  `RDY-${String(id).padStart(4, "0")}`;
