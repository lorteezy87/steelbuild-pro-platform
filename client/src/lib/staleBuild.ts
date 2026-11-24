/**
 * A deploy replaces the hashed script files. A tab that was open before the deploy still points at the old
 * names, so the next screen it opens fails to load. Vite reports that as "vite:preloadError".
 * Reload once to pick up the new build. Never while offline (the field copy must stay on screen) and never
 * twice within a minute (a genuinely missing file must not turn into a reload loop).
 */
export const STALE_BUILD_KEY = "sb-stale-build-reload";
const ONCE_PER_MS = 60_000;

type Env = {
  online: boolean;
  path: string;
  now: number;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
};

export function shouldReloadForStaleBuild(env: Env): boolean {
  if (!env.online || env.path.startsWith("/field-offline") || !env.storage)
    return false;
  try {
    const last = Number(env.storage.getItem(STALE_BUILD_KEY) || 0);
    if (env.now - last < ONCE_PER_MS) return false;
    env.storage.setItem(STALE_BUILD_KEY, String(env.now));
    return true;
  } catch {
    // Storage blocked: without a record of the last reload there is no loop guard, so do not reload.
    return false;
  }
}

export function installStaleBuildReload(win: Window = window) {
  win.addEventListener("vite:preloadError", event => {
    let storage: Storage | null = null;
    try {
      storage = win.sessionStorage;
    } catch {
      storage = null;
    }
    if (
      !shouldReloadForStaleBuild({
        online: win.navigator.onLine,
        path: win.location.pathname,
        now: Date.now(),
        storage,
      })
    )
      return;
    // Handled here; without this the error also reaches the error screen for a moment before the reload.
    event.preventDefault();
    win.location.reload();
  });
}
