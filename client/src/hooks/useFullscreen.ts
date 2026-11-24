import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

/**
 * Full screen for one panel (3D viewer, lift planner, Gantt) without remounting it.
 *
 * How it works: the panel's container gets the `ks-fs` class (position: fixed; inset: 0; z-index 45 — above
 * the app header/sidebar, below menus, dialogs and toasts at z-50) and, where the browser supports it,
 * the whole document enters native fullscreen to hide the browser chrome. Native fullscreen is requested
 * on <html>, not on the panel, so popovers, dropdowns, dialogs and toasts (portaled to <body>) stay
 * visible. Where the Fullscreen API is missing or refused (iPhone Safari, iframes without permission) the
 * panel still fills the window.
 *
 * Keys: Esc exits (native fullscreen handles its own Esc); optional `hotkey` (default "shift+f"; plain F is
 * Fit in the 3D viewer and starts typing in the Gantt grid) toggles while focus is not in a text field. Leaving native fullscreen with the browser's own controls also exits.
 * Caveat: an ancestor with transform/filter/contain would trap `position: fixed`; keep the panel's
 * ancestors free of those.
 */
export function useFullscreen<T extends HTMLElement>(
  ref: RefObject<T | null>,
  opts: { hotkey?: string | false; onChange?: (active: boolean) => void } = {}
) {
  const [active, setActive] = useState(false);
  const activeRef = useRef(false);
  const ownsNative = useRef(false);
  const onChange = useRef(opts.onChange);
  onChange.current = opts.onChange;

  const apply = useCallback(
    (on: boolean) => {
      activeRef.current = on;
      setActive(on);
      const el = ref.current;
      if (el) el.classList.toggle("ks-fs", on);
      document.documentElement.classList.toggle("ks-fs-open", on);
      onChange.current?.(on);
      // Let canvases / virtualised lists re-measure after the layout change.
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    },
    [ref]
  );

  const exit = useCallback(() => {
    if (!activeRef.current) return;
    apply(false);
    if (ownsNative.current && document.fullscreenElement) {
      ownsNative.current = false;
      document.exitFullscreen?.().catch(() => undefined);
    }
    ownsNative.current = false;
  }, [apply]);

  const enter = useCallback(() => {
    if (activeRef.current) return;
    apply(true);
    const root = document.documentElement;
    if (
      !document.fullscreenElement &&
      document.fullscreenEnabled &&
      root.requestFullscreen
    ) {
      root
        .requestFullscreen({ navigationUI: "hide" })
        .then(() => {
          ownsNative.current = true;
        })
        .catch(() => {
          ownsNative.current = false; // still full-window
        });
    }
  }, [apply]);

  const toggle = useCallback(
    () => (activeRef.current ? exit() : enter()),
    [enter, exit]
  );

  useEffect(() => {
    const onFs = () => {
      // The user left native fullscreen (browser Esc / controls): leave our mode too.
      if (!document.fullscreenElement && ownsNative.current) {
        ownsNative.current = false;
        if (activeRef.current) apply(false);
      }
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, [apply]);

  const hotkey = opts.hotkey === undefined ? "shift+f" : opts.hotkey;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (
        e.key === "Escape" &&
        activeRef.current &&
        !document.fullscreenElement
      ) {
        // Leave dialogs/menus to close first: they stop propagation / prevent default on Escape.
        if (
          !shouldExitFullscreen(
            e,
            activeRef.current,
            !!document.fullscreenElement,
            !!document.querySelector(
              "[role=dialog][data-state=open], [role=alertdialog][data-state=open], [role=menu][data-state=open]"
            )
          )
        )
          return;
        e.preventDefault();
        exit();
        return;
      }
      if (!hotkey || e.ctrlKey || e.metaKey || e.altKey) return;
      const spec = parseHotkey(hotkey);
      if (e.key.toLowerCase() !== spec.key || e.shiftKey !== spec.shift) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, toggle, hotkey]);

  // Leaving the page (route change / unmount) must not leave the document locked in fullscreen.
  useEffect(
    () => () => {
      if (activeRef.current) {
        document.documentElement.classList.remove("ks-fs-open");
        if (ownsNative.current && document.fullscreenElement)
          document.exitFullscreen?.().catch(() => undefined);
      }
    },
    []
  );

  return { active, enter, exit, toggle };
}

/** Bubble-phase arbitration: a menu/dialog or an editor's prevented Escape owns the key first. */
export function shouldExitFullscreen(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented">,
  active: boolean,
  native: boolean,
  overlay: boolean
): boolean {
  return (
    event.key === "Escape" &&
    active &&
    !native &&
    !overlay &&
    !event.defaultPrevented
  );
}

/** Canvas-local shortcuts must defer Escape to their owning panel, including CSS fallback fullscreen. */
export function isInFullscreenPanel(target: Element): boolean {
  return target.closest(".ks-fs") !== null;
}

/** "f" | "shift+f" → key + whether Shift is required. */
export function parseHotkey(hotkey: string): { key: string; shift: boolean } {
  const parts = hotkey.toLowerCase().split("+");
  return { key: parts[parts.length - 1], shift: parts.includes("shift") };
}

export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type;
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "range",
      "color",
      "reset",
    ].includes(type);
  }
  return el.isContentEditable;
}
