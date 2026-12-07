import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Channels } from "../dashboard/Channels";
import { Deals } from "../dashboard/Deals";
import { Insights } from "../dashboard/Insights";
import { Kpis } from "../dashboard/Kpis";
import { Revenue } from "../dashboard/Revenue";
import { WinRate } from "../dashboard/WinRate";
import { ClockProvider } from "../lib/clock";
import { useReveal, type RevealOptions } from "./useReveal";
import s from "./CardTile.module.css";

export type CardName = "winRate" | "kpis" | "revenue" | "channels" | "insights" | "deals";

/** each card's own size on the dashboard, dashboard px */
export const CARD_SIZE: Record<CardName, readonly [number, number]> = {
  winRate: [432, 400],
  kpis: [360, 400],
  revenue: [576, 400],
  channels: [512, 424],
  insights: [352, 424],
  deals: [504, 424],
};

const card = (name: CardName, ready: boolean): ReactNode => {
  switch (name) {
    case "winRate":
      return <WinRate ready={ready} />;
    case "kpis":
      return <Kpis ready={ready} />;
    case "revenue":
      return <Revenue ready={ready} />;
    case "channels":
      return <Channels ready={ready} />;
    case "insights":
      return <Insights ready={ready} />;
    case "deals":
      return <Deals />;
  }
};

// One of haelith's cards on its own, as the real component: placed at the top left of its own box instead of in the
// dashboard's grid, at `size` (dashboard px; the card's own size by default), and scaled to the tile's width. The
// cards' layouts hang off their left and right edges, so a set of them can share one size. It plays its stretch of
// the timeline as it scrolls into view.
export function CardTile({
  name,
  label,
  size,
  ...reveal
}: { name: CardName; label: string; size?: readonly [number, number] } & RevealOptions) {
  const ref = useRef<HTMLDivElement>(null);
  const { source, near, ready } = useReveal(ref, reveal);
  const [scale, setScale] = useState(0);
  const [w, h] = size ?? CARD_SIZE[name];

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(el.offsetWidth / w);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);

  // every card reads its place and size from these tokens; here they put it at 0, 0 at w × h
  const box = {
    "--win-left": "0px",
    "--kpi-left": "0px",
    "--rev-left": "0px",
    "--ch-left": "0px",
    "--ai-left": "0px",
    "--deals-left": "0px",
    "--row-1-top": "0px",
    "--row-2-top": "0px",
    "--win-width": `${w}px`,
    "--kpi-width": `${w}px`,
    "--rev-width": `${w}px`,
    "--ch-width": `${w}px`,
    "--ai-width": `${w}px`,
    "--deals-width": `${w}px`,
    "--row-1-height": `${h}px`,
    "--row-2-height": `${h}px`,
    width: `${w}px`,
    height: `${h}px`,
    transform: `scale(${scale})`,
  } as CSSProperties;

  return (
    <div ref={ref} className={s.tile} style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label={label}>
      <div className={s.box} style={box} aria-hidden="true">
        {near && <ClockProvider value={source}>{card(name, ready)}</ClockProvider>}
      </div>
    </div>
  );
}
