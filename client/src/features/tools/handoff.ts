/**
 * Hand a calculated weight from the steel weight calculator to the lift planner (same browser tab session).
 * OWNER: lead. Both the calculators and lift modules use this; do not change the shape.
 */
export type LiftLoadHandoff = { lb: number; label: string; at: number };
const KEY = "sbp.liftLoadHandoff";
const CHANGE_EVENT = "sbp:lift-load-handoff";
const MAX_AGE_MS = 30 * 60 * 1000;

function notifyLiftLoad(): void {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

/** Watch same-tab changes and native storage notifications; call the returned cleanup on unmount.
 * sessionStorage stays scoped to this tab (native events cover other documents sharing its session).
 */
export function subscribeLiftLoad(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Store a load for the lift planner to pick up (overwrites any earlier one). */
export function sendLiftLoad(load: { lb: number; label: string }): void {
  if (!Number.isFinite(load.lb) || load.lb <= 0) return;
  try {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({
        lb: load.lb,
        label: load.label.slice(0, 160),
        at: Date.now(),
      })
    );
    notifyLiftLoad();
  } catch {
    /* storage unavailable (private mode) — the user can type the weight instead */
  }
}

/** Read the pending load without removing it (null if none or older than 30 minutes). */
export function peekLiftLoad(): LiftLoadHandoff | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LiftLoadHandoff>;
    if (
      typeof v.lb !== "number" ||
      !Number.isFinite(v.lb) ||
      v.lb <= 0 ||
      typeof v.at !== "number"
    )
      return null;
    if (Date.now() - v.at > MAX_AGE_MS) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    return {
      lb: v.lb,
      label: typeof v.label === "string" ? v.label : "Calculated load",
      at: v.at,
    };
  } catch {
    return null;
  }
}

/** Remove the pending load (after it was applied or dismissed). */
export function clearLiftLoad(): void {
  try {
    sessionStorage.removeItem(KEY);
    notifyLiftLoad();
  } catch {
    /* ignore */
  }
}
