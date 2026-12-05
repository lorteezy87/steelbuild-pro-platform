/**
 * Asks before the browser's Back or Forward button leaves a screen that has unsaved work.
 *
 * This listener is added when the app's script first loads, on purpose. The router also listens for
 * Back, and listeners run in the order they were added: if the router hears it first it switches
 * screens at once, the editor is gone, and there is nothing left to ask about. Being first is what
 * lets this hold the screen in place. (That is why an editor cannot simply add its own listener.)
 *
 * An editor says what to protect with setLeaveGuard, and clears it when it closes or is saved.
 */
type Guard = {
  /** The address of the screen being protected. */
  href: string;
  state: unknown;
  /** Resolves true when the person chooses to leave. */
  ask: () => Promise<boolean>;
};

let guard: Guard | null = null;
let leaving = false;
// The browser's own method, taken before the router wraps it, so putting the address back is silent.
const nativePush = history.pushState;

window.addEventListener(
  "popstate",
  event => {
    const held = guard;
    if (!held || leaving || window.location.href === held.href) return;
    // The browser has already moved. Put this screen's address back before anything else hears of it,
    // then ask. A yes goes back one step, which is where the browser was heading.
    event.stopImmediatePropagation();
    nativePush.call(history, held.state, "", held.href);
    void held.ask().then(yes => {
      if (!yes || guard !== held) return;
      leaving = true;
      history.back();
    });
  },
  true
);

export function setLeaveGuard(next: Guard | null) {
  guard = next;
  leaving = false;
}
/** The person has agreed to leave: the next navigation goes through unasked. */
export function allowLeave() {
  leaving = true;
}
export const leaveAllowed = () => leaving;
