import { useSyncExternalStore } from "react";

export const WIDE = "(min-width: 1280px)";

/** True on screens wide enough for the two-column workspace (Tailwind xl). */
export function useWide() {
  return useSyncExternalStore(
    notify => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => window.matchMedia(WIDE).matches,
    () => false
  );
}
