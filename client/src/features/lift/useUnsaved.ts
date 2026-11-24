import { useEffect } from "react";
/** Scope guards to this mounted editor; restore the app's existing (wouter) History methods. */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const ask = () =>
        window.confirm(
          "This lift plan has unsaved changes. Leave without saving?"
        ),
      current = window.location.href,
      currentState: unknown = history.state;
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const push = history.pushState,
      replace = history.replaceState;
    const wrap = (original: History["pushState"]): History["pushState"] =>
      function (data, unused, url) {
        const destination = url
          ? new URL(String(url), window.location.href).href
          : window.location.href;
        if (destination !== window.location.href && !ask()) return;
        original.call(history, data, unused, url);
      };
    const guardedPush = wrap(push),
      guardedReplace = wrap(replace);
    history.pushState = guardedPush;
    history.replaceState = guardedReplace;
    const pop = (e: PopStateEvent) => {
      if (window.location.href === current) return;
      if (!ask()) {
        e.stopImmediatePropagation();
        push.call(history, currentState, "", current);
      }
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", pop, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", pop, true);
      if (history.pushState === guardedPush) history.pushState = push;
      if (history.replaceState === guardedReplace)
        history.replaceState = replace;
    };
  }, [dirty]);
}
