import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import ui from "./ui.module.css";

// A block that rises in once, the first time it scrolls into view. `delay` (ms) staggers blocks in a row.
export function Reveal({
  children,
  className,
  delay = 0,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: "div" | "li" | "article";
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // a block already on screen at load rises in straight away, without waiting for the observer's first report
    const show = () => {
      el.dataset.in = "";
    };
    let timer = 0;
    if (el.getBoundingClientRect().top < window.innerHeight) timer = window.setTimeout(show, 0);
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        show();
        io.disconnect();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
    };
  }, []);
  const style = { "--rise-delay": `${delay}ms` } as CSSProperties;
  return (
    <Tag
      ref={ref as never}
      className={className ? `${ui.rise} ${className}` : ui.rise}
      style={style}
    >
      {children}
    </Tag>
  );
}
