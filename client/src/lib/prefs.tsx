import { trpc } from "@/lib/trpc";
import {
  DEFAULT_PREFS,
  mergeOverrides,
  resetOverrides,
  resolvePrefs,
  sanitizeOverrides,
  type Prefs,
  type PrefsPatch,
  type PrefsSection,
} from "@shared/prefs";
import {
  useCallback,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";

/**
 * Client side of personal settings (shared/prefs.ts).
 *
 * A module-level store holds the effective settings so plain functions
 * (lib/format.ts, units) can read them synchronously via getPrefs(). The store
 * is seeded from a per-user localStorage cache for instant first paint, then
 * replaced by the server copy. `usePrefs()` re-renders on change.
 */
const CACHE_PREFIX = "sbp.prefs.v1:";

let current: Prefs = DEFAULT_PREFS;
let currentUser: number | null = null;
let overrides: PrefsPatch = {};
let companyDefaults: Prefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();
let loaded = false;
let cached = false;
let loadError: string | null = null;
let confirmed: PrefsPatch = {};
type Change = { patch?: PrefsPatch; section?: PrefsSection; reset?: boolean };
let pending: Change[] = [];
let writeQueue: Promise<unknown> = Promise.resolve();
const applyChange = (base: PrefsPatch, c: Change) =>
  c.reset
    ? resetOverrides(base, c.section)
    : mergeOverrides(base, c.patch ?? {});
function reconcile() {
  overrides = pending.reduce(applyChange, confirmed);
  publish(resolvePrefs(companyDefaults, overrides));
}

export function getPrefs(): Prefs {
  return current;
}

/** Theme may use its legacy instant cache until a per-user snapshot is available. */
export function hasPrefsSnapshot(): boolean {
  return loaded || cached;
}

export function subscribePrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function publish(next: Prefs) {
  current = next;
  if (currentUser != null) {
    try {
      localStorage.setItem(
        CACHE_PREFIX + currentUser,
        JSON.stringify({ prefs: next, overrides, companyDefaults })
      );
    } catch {
      /* storage full or blocked: the server copy still applies */
    }
  }
  listeners.forEach(fn => fn());
}

function seedFromCache(userId: number) {
  if (currentUser === userId) return;
  currentUser = userId;
  loaded = false;
  cached = false;
  loadError = null;
  pending = [];
  companyDefaults = DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + userId);
    if (raw) {
      const c = JSON.parse(raw) as {
        prefs?: unknown;
        overrides?: unknown;
        companyDefaults?: unknown;
      };
      overrides = sanitizeOverrides(c.overrides ?? {});
      confirmed = overrides;
      companyDefaults = resolvePrefs(c.companyDefaults ?? {}, {});
      current = resolvePrefs(c.companyDefaults ?? {}, c.overrides ?? {});
      cached = true;
      listeners.forEach(fn => fn());
      return;
    }
  } catch {
    /* corrupt cache: ignore */
  }
  overrides = {};
  confirmed = {};
  current = DEFAULT_PREFS;
  listeners.forEach(fn => fn());
}

type Snapshot = {
  prefs: Prefs;
  overrides: PrefsPatch;
  companyDefaults: Prefs;
  version: number;
};

function accept(s: Snapshot) {
  confirmed = s.overrides;
  companyDefaults = s.companyDefaults;
  loaded = true;
  loadError = null;
  reconcile();
}

/** Mount once inside the signed-in app (App.tsx). Loads and keeps settings in sync. */
export function PrefsProvider({
  userId,
  children,
}: {
  userId: number;
  children: ReactNode;
}) {
  seedFromCache(userId);
  const q = trpc.prefs.get.useQuery(undefined, {
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (q.data && !pending.length) accept(q.data as Snapshot);
  }, [q.data]);
  useEffect(() => {
    if (q.error) {
      loadError = q.error.message;
      publish({ ...current });
    }
  }, [q.error]);
  return <>{children}</>;
}

/** Effective settings plus update/reset helpers. Updates apply instantly, then sync. */
export function usePrefs() {
  const prefs = useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);
  const utils = trpc.useUtils();
  const updateM = trpc.prefs.update.useMutation();
  const resetM = trpc.prefs.reset.useMutation();

  const update = useCallback(
    async (patch: PrefsPatch) => {
      const owner = currentUser;
      const change: Change = { patch };
      pending.push(change);
      reconcile();
      const task = writeQueue
        .catch(() => {})
        .then(async () => {
          try {
            const s = (await updateM.mutateAsync({ patch })) as Snapshot;
            if (owner !== currentUser) return;
            pending = pending.filter(c => c !== change);
            accept(s);
            utils.prefs.get.setData(undefined, s as never);
          } catch (e) {
            if (owner === currentUser) {
              pending = pending.filter(c => c !== change);
              reconcile();
            }
            throw e;
          }
        });
      writeQueue = task;
      return task;
    },
    [updateM, utils]
  );

  const reset = useCallback(
    async (section?: PrefsSection) => {
      const owner = currentUser;
      const change: Change = { reset: true, section };
      pending.push(change);
      reconcile();
      const task = writeQueue
        .catch(() => {})
        .then(async () => {
          try {
            const s = (await resetM.mutateAsync({ section })) as Snapshot;
            if (owner !== currentUser) return;
            pending = pending.filter(c => c !== change);
            accept(s);
            utils.prefs.get.setData(undefined, s as never);
          } catch (e) {
            if (owner === currentUser) {
              pending = pending.filter(c => c !== change);
              reconcile();
            }
            throw e;
          }
        });
      writeQueue = task;
      return task;
    },
    [resetM, utils]
  );

  return {
    prefs,
    overrides,
    companyDefaults,
    update,
    reset,
    saving: pending.length > 0 || updateM.isPending || resetM.isPending,
    loaded,
    error: loadError,
  };
}
