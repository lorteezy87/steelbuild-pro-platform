import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Dashboard } from "../dashboard/Dashboard";
import { ClockProvider } from "../lib/clock";
import { useReveal, type RevealOptions } from "./useReveal";
import s from "./DashboardCrop.module.css";

/** a box on haelith's 1920 × 1080 dashboard: x, y, width, height in dashboard px */
export type Box = readonly [number, number, number, number];

// A window onto one box of the whole dashboard, scaled to its width: the hero shows the device frame and everything
// in it; the Flow section shows the sidebar and the top bar. It plays its stretch of the timeline as it scrolls into
// view (useReveal). `bare` drops the window's own background and rim, for a box that is already a whole object.
export function DashboardCrop({
  box,
  label,
  bare = false,
  ...reveal
}: { box: Box; label: string; bare?: boolean } & RevealOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const { source, near, ready } = useReveal(ref, reveal);
  const [scale, setScale] = useState(0);
  const [x, y, w, h] = box;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(el.offsetWidth / w);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);

  const style = { aspectRatio: `${w} / ${h}` } as CSSProperties;
  const plane = { transform: `scale(${scale}) translate(${-x}px, ${-y}px)` } as CSSProperties;

  return (
    <div ref={ref} className={bare ? `${s.crop} ${s.bare}` : s.crop} style={style} role="img" aria-label={label}>
      <div className={s.plane} style={plane} aria-hidden="true">
        {near && (
          <ClockProvider value={source}>
            <Dashboard ready={ready} />
          </ClockProvider>
        )}
      </div>
    </div>
  );
}
