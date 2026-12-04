import { cn } from "@/lib/utils";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A horizontally scrolling row of tabs that never hides where you are:
 * the active tab is scrolled into view, and a soft fade on either edge shows there is more to scroll to.
 */
export function ScrollTabs({
  activeKey,
  children,
  className,
  lead,
  trail,
}: {
  activeKey: string;
  children: ReactNode;
  className?: string;
  lead?: ReactNode;
  /** Stays put at the end of the row, outside the part that scrolls. */
  trail?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = () => {
    const el = row.current;
    if (el)
      setEdge({
        left: el.scrollLeft > 4,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
      });
  };
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const active = el.querySelector<HTMLElement>("[data-active='true']");
    if (active) {
      // Centre the active tab without moving the page itself.
      const target =
        active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
      el.scrollTo({ left: Math.max(0, target), behavior: "auto" });
    }
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [activeKey]);
  return (
    <div className={cn("relative flex min-w-0 items-stretch", className)}>
      {lead}
      <div className="relative min-w-0 flex-1">
        <div
          ref={row}
          onScroll={measure}
          className="flex gap-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {children}
        </div>
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[var(--ks-paper)] to-transparent transition-opacity",
            edge.left ? "opacity-100" : "opacity-0"
          )}
        />
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[var(--ks-paper)] to-transparent transition-opacity",
            edge.right ? "opacity-100" : "opacity-0"
          )}
        />
      </div>
      {trail}
    </div>
  );
}
