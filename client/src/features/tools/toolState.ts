import { useSyncExternalStore } from "react";
/** One shared browser store per key: closing a Radix sheet unmounts children but
 * never discards tool state. Full page + quick drawer also stay synchronized.
 * JSON caches are validated by each caller; blocked storage falls back to memory.
 */
type Store = { value: unknown; listeners: Set<() => void> };
const stores = new Map<string, Store>();
export function useToolState<T>(
  key: string,
  initial: () => T,
  validate: (value: unknown) => value is T
): [T, (change: T | ((prev: T) => T)) => void] {
  let store = stores.get(key);
  if (!store) {
    let value = initial();
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (validate(parsed)) value = parsed;
      }
    } catch {
      /* corrupt/blocked storage: use default */
    }
    store = { value, listeners: new Set() };
    stores.set(key, store);
  }
  const current = store;
  const value = useSyncExternalStore(
    fn => {
      current.listeners.add(fn);
      return () => current.listeners.delete(fn);
    },
    () => current.value as T,
    () => current.value as T
  );
  const set = (change: T | ((prev: T) => T)) => {
    const next =
      typeof change === "function"
        ? (change as (prev: T) => T)(current.value as T)
        : change;
    current.value = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* preserve in-memory state */
    }
    current.listeners.forEach(fn => fn());
  };
  return [value, set];
}
export const toolInputClass =
  "h-12 min-w-0 w-full rounded-md border border-[var(--ks-rule)] bg-[var(--ks-paper)] px-3 text-base text-[var(--ks-ink)] focus-visible:outline-2 focus-visible:outline-[var(--ks-accent)]";
export const toolButtonClass = "min-h-12";
