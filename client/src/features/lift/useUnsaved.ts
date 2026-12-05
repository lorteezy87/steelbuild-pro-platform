import { confirmAction } from "@/components/ks/confirmAction";
import { useEffect } from "react";
/** Scope guards to this mounted editor; restore the app's existing (wouter) History methods. */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const question = {
      title: "Leave this lift plan without saving?",
      body: "The changes since the last save are lost.",
      confirmLabel: "Leave without saving",
    };
    // The browser's Back button has to be answered before this handler returns, which only the
    // browser's own box can do. Links and buttons inside the app use the app's dialog.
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
        if (destination === window.location.href)
          return void original.call(history, data, unused, url);
        // Held until answered; a yes carries on to where the click was going.
        void confirmAction(question).then(yes => {
          if (!yes) return;
          // The router listens on the original method, so calling it is what moves the page.
          original.call(history, data, unused, url);
        });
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
