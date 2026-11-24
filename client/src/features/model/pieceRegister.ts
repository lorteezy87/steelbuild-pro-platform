import {
  recordCurrent,
  type Stage,
  type WorkspaceRecord,
} from "@shared/workspace";

/** Rows per page in the verification piece list. */
export const REGISTER_PAGE = 75;

/** True when the milestone is complete on the piece's current (not stale) record. */
export function isStageDone(
  record: WorkspaceRecord | undefined,
  fingerprint: string,
  stage: Stage
): boolean {
  return recordCurrent(record, fingerprint) && !!record!.stages[stage];
}

/**
 * Work date (YYYY-MM-DD) of the most recent milestone event that completed the
 * stage, when the stage is complete on the current record; otherwise null.
 * The work date is the field date entered with the update, not the save time.
 */
export function stageDate(
  record: WorkspaceRecord | undefined,
  fingerprint: string,
  stage: Stage
): string | null {
  if (!isStageDone(record, fingerprint, stage)) return null;
  const events = record!.events;
  for (let i = events.length - 1; i >= 0; i--) {
    const a = events[i].action;
    if (a.kind === "stage" && a.stage === stage) return a.done ? a.date : null;
  }
  return null;
}

/** "Show" filter values that select on erection; other values are handled by the workspace. */
export function matchesErectionFilter(
  filter: string,
  record: WorkspaceRecord | undefined,
  fingerprint: string
): boolean | null {
  if (filter === "erected") return isStageDone(record, fingerprint, "erected");
  if (filter === "not-erected")
    return !isStageDone(record, fingerprint, "erected");
  return null;
}

/** Zero-based list page that contains the key, or null when it is not in the list. */
export function pageOf(
  keys: readonly string[],
  key: string,
  size = REGISTER_PAGE
): number | null {
  const i = keys.indexOf(key);
  return i < 0 ? null : Math.floor(i / size);
}

/** Where the piece list sits on wide screens. */
export type RegisterLayout = "below" | "beside";
export const REGISTER_LAYOUT_KEY = "sbp.verification.listLayout";

export function readRegisterLayout(
  storage: Pick<Storage, "getItem"> | undefined
): RegisterLayout {
  try {
    return storage?.getItem(REGISTER_LAYOUT_KEY) === "beside"
      ? "beside"
      : "below";
  } catch {
    return "below";
  }
}

export function writeRegisterLayout(
  storage: Pick<Storage, "setItem"> | undefined,
  layout: RegisterLayout
) {
  try {
    storage?.setItem(REGISTER_LAYOUT_KEY, layout);
  } catch {
    // Storage can be unavailable (private mode, quota); the choice then lasts for the visit.
  }
}
