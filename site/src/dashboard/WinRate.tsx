import { useId, useRef } from "react";
import { WIN_RATE } from "./content";
import { GAUGE, GAUGE_ARC, GAUGE_RING, RING_TICK_WIDTH, gaugeTicks } from "../lib/charts";
import { useClock } from "../lib/clock";
import { gaugeFill, TICK_DIM, tickLit, type Moment } from "../lib/timeline";
import card from "./Card.module.css";
import styles from "./WinRate.module.css";

const RATE = WIN_RATE.value / 100;
const TICKS = gaugeTicks(RATE);

// Deal Win Rate: a half-ring gauge with 49 ticks and a white arc over a faint glow of itself, the rate in big
// white type. Stop 1 (M2): the arc fills to the rate and the number counts up; each tick lights as the arc passes.
export function WinRate({ ready }: { ready: boolean }) {
  const id = useId();
  const arcRefs = useRef<(SVGPathElement | null)[]>([]);
  const tickRefs = useRef<(SVGLineElement | null)[]>([]);
  const numberRef = useRef<HTMLSpanElement>(null);

  useClock(({ t }: Moment) => {
    const g = gaugeFill(t);
    arcRefs.current.forEach((arc) => arc?.setAttribute("stroke-dashoffset", String(1 - RATE * g)));
    if (numberRef.current) numberRef.current.textContent = (WIN_RATE.value * g).toFixed(1);
    tickRefs.current.forEach((line, i) => {
      if (line) line.style.opacity = tickLit(TICKS[i].share, RATE, g) ? "" : String(TICK_DIM);
    });
  }, ready);

  const gradient = `${id}-arc`;
  const glow = `${id}-glow`;
  const ring = `${id}-ring`;
  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={card.title}>{WIN_RATE.title}</div>
      <div className={card.meta}>{WIN_RATE.period}</div>
      <svg className={styles.gauge} viewBox={`0 0 ${GAUGE.width} ${GAUGE.height}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradient} x1="0" x2="1">
            <stop offset="0" className={styles.from} />
            <stop offset=".55" className={styles.mid} />
            <stop offset="1" className={styles.to} />
          </linearGradient>
          <filter id={glow} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="10" />
          </filter>
          <mask id={ring} maskUnits="userSpaceOnUse" x="0" y="0" width={GAUGE.width} height={GAUGE.height}>
            {GAUGE_RING.map((tick, i) => (
              <line key={i} {...tick} stroke="#fff" strokeWidth={RING_TICK_WIDTH} strokeLinecap="round" />
            ))}
          </mask>
        </defs>
        <path d={GAUGE_ARC} className={styles.track} mask={`url(#${ring})`} />
        {[true, false].map((isGlow, k) => (
          <path
            key={k}
            ref={(el) => {
              arcRefs.current[k] = el;
            }}
            d={GAUGE_ARC}
            className={isGlow ? `${styles.arc} ${styles.arcGlow}` : styles.arc}
            stroke={`url(#${gradient})`}
            filter={isGlow ? `url(#${glow})` : undefined}
            mask={isGlow ? undefined : `url(#${ring})`}
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset="1"
          />
        ))}
        <g>
          {TICKS.map((tick, i) => (
            <line
              key={i}
              ref={(el) => {
                tickRefs.current[i] = el;
              }}
              x1={tick.x1}
              y1={tick.y1}
              x2={tick.x2}
              y2={tick.y2}
              className={`${styles.tick} ${styles[tick.tone]} ${tick.big ? styles.big : styles.small}`}
            />
          ))}
        </g>
      </svg>
      <div className={styles.number}>
        <span ref={numberRef} className={styles.value}>
          0.0
        </span>
        <span className={styles.unit}>%</span>
      </div>
      <div className={`${card.sub} ${styles.caption}`}>{WIN_RATE.caption}</div>
    </div>
  );
}
