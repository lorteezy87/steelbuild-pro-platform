import { useEffect, useRef, useState } from "react";

/**
 * One tooltip for the whole app, for places with too many small targets to give each its own
 * (a schedule has hundreds of row buttons). Any element with `data-hint="..."` shows its hint on
 * hover and on keyboard focus, which the browser's own `title` tooltip does not do on focus.
 *
 * An element that still carries a plain `title` is taken over the moment it is hovered or focused:
 * the title becomes its hint, so the browser's slow, mouse-only tooltip never shows anywhere.
 *
 * A hint is extra help, never the name: the element still needs visible text or an aria-label.
 * Mounted once at the root of the app.
 */
type Shown = { text: string; left: number; top: number; above: boolean };

const DELAY_MS = 350;
const GAP = 6;

export function Hints() {
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const owner = useRef<Element | null>(null);

  useEffect(() => {
    const hide = () => {
      window.clearTimeout(timer.current);
      owner.current = null;
      setShown(null);
    };
    const place = (el: Element): Shown | null => {
      const text = el.getAttribute("data-hint");
      if (!text) return null;
      const box = el.getBoundingClientRect();
      // Below the element, or above it when there is no room below.
      const above = box.bottom + 48 > window.innerHeight;
      return {
        text,
        left: Math.min(
          Math.max(box.left + box.width / 2, 12),
          window.innerWidth - 12
        ),
        top: above ? box.top - GAP : box.bottom + GAP,
        above,
      };
    };
    const show = (target: EventTarget | null, wait: number) => {
      const el =
        target instanceof Element
          ? target.closest("[data-hint], [title]:not(iframe)")
          : null;
      // Outside an SVG, a title attribute is the browser's tooltip. Take it over.
      const title = el instanceof HTMLElement ? el.getAttribute("title") : null;
      if (el && title != null) {
        if (title && !el.hasAttribute("data-hint"))
          el.setAttribute("data-hint", title);
        el.removeAttribute("title");
      }
      if (el === owner.current) return;
      hide();
      if (!el) return;
      owner.current = el;
      timer.current = window.setTimeout(() => {
        if (owner.current === el && el.isConnected) setShown(place(el));
      }, wait);
    };
    const over = (event: MouseEvent) => {
      // A finger does not hover: the tap acts, and the hint would only cover what was tapped.
      if (window.matchMedia("(hover: none)").matches) return;
      show(event.target, DELAY_MS);
    };
    const focus = (event: FocusEvent) => {
      const el = event.target instanceof Element ? event.target : null;
      // Keyboard focus only: a click also focuses, and the person already knows what they clicked.
      if (el?.matches(":focus-visible")) show(el, 0);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("mouseover", over);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (!shown) return null;
  return (
    <div
      role="tooltip"
      data-hint-layer
      className="pointer-events-none fixed z-[100] max-w-xs -translate-x-1/2 whitespace-pre-line rounded-md bg-[var(--ks-solid)] px-2.5 py-1.5 text-xs text-[var(--ks-solid-ink)] shadow-[0_4px_12px_rgba(16,24,40,0.18)]"
      style={{
        left: shown.left,
        top: shown.top,
        transform: `translate(-50%, ${shown.above ? "-100%" : "0"})`,
      }}
    >
      {shown.text}
    </div>
  );
}
