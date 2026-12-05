import { confirmAction } from "@/components/ks/confirmAction";
import { allowLeave, leaveAllowed, setLeaveGuard } from "@/lib/leaveGuard";
import { useEffect } from "react";

/**
 * While a lift plan has unsaved changes, leaving the page asks first, in the app's own dialog:
 * a link or button inside the app, and the browser's Back and Forward buttons (see leaveGuard.ts).
 *
 * Closing the tab or reloading still shows the browser's own box. Browsers do not let a page put
 * its own dialog there.
 *
 * Scope guards to this mounted editor; restore the app's existing (wouter) History methods.
 */
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const ask = () =>
      confirmAction({
        title: "Leave this lift plan without saving?",
        body: "The changes since the last save are lost.",
        confirmLabel: "Leave without saving",
      });
    setLeaveGuard({
      href: window.location.href,
      state: history.state as unknown,
      ask,
    });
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
        if (leaveAllowed() || destination === window.location.href)
          return void original.call(history, data, unused, url);
        // Held until answered; a yes carries on to where the click was going.
        void ask().then(yes => {
          if (!yes) return;
          allowLeave();
          // The router listens on the original method, so calling it is what moves the page.
          original.call(history, data, unused, url);
        });
      };
    const guardedPush = wrap(push),
      guardedReplace = wrap(replace);
    history.pushState = guardedPush;
    history.replaceState = guardedReplace;
    window.addEventListener("beforeunload", unload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener("beforeunload", unload);
      if (history.pushState === guardedPush) history.pushState = push;
      if (history.replaceState === guardedReplace)
        history.replaceState = replace;
    };
  }, [dirty]);
}
