import { useId, useRef } from "react";
import { REVENUE } from "./content";
import { CHART, revenueChart } from "../lib/charts";
import { useClock } from "../lib/clock";
import { chartReveal, type Moment } from "../lib/timeline";
import card from "./Card.module.css";
import styles from "./Revenue.module.css";

const CHART_DATA = revenueChart(REVENUE.values);
const CLIP_PAD = 10; // the clip runs this far past the chart on each side, so the line's caps and end dot show whole

// Monthly revenue: the total with its change, a 1M / 6M / 1Y switch, and a smooth line over a soft fill with an
// end dot. Stop 6 (M7): the line draws in left to right as its clip widens.
export function Revenue({ ready }: { ready: boolean }) {
  const id = useId();
  const clipRef = useRef<SVGRectElement>(null);

  useClock(({ t }: Moment) => {
    clipRef.current?.setAttribute("width", String((CHART.width + 2 * CLIP_PAD) * chartReveal(t)));
  }, ready);

  const { width: W, height: H } = CHART;
  const [endX, endY] = CHART_DATA.end;
  const last = REVENUE.months.length - 1;
  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={card.title}>{REVENUE.title}</div>
      <div className={styles.total}>
        {`${REVENUE.total} `}
        <span className={styles.change}>{REVENUE.change}</span>
      </div>
      <div className={styles.ranges}>
        {REVENUE.ranges.map((range, i) => (
          <span key={range} className={i === REVENUE.activeRange ? `${styles.range} ${styles.active}` : styles.range}>
            {range}
          </span>
        ))}
      </div>
      <svg className={styles.chart} viewBox={`0 -4 ${W} ${H + 34}`} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-line`} x1="0" x2="1">
            <stop className={styles.lineFrom} />
            <stop offset=".7" className={styles.lineMid} />
            <stop offset="1" className={styles.lineTo} />
          </linearGradient>
          <linearGradient id={`${id}-area`} x1="0" x2="0" y1="0" y2="1">
            <stop className={styles.areaTop} />
            <stop offset="1" className={styles.areaBottom} />
          </linearGradient>
          <clipPath id={`${id}-clip`}>
            <rect ref={clipRef} x={-CLIP_PAD} y="-20" width={W + 2 * CLIP_PAD} height={H + 60} />
          </clipPath>
        </defs>
        {CHART_DATA.grid.map((y) => (
          <line key={y} x1="0" x2={W} y1={y} y2={y} className={styles.grid} />
        ))}
        <g clipPath={`url(#${id}-clip)`}>
          <path d={CHART_DATA.area} fill={`url(#${id}-area)`} />
          <path d={CHART_DATA.line} className={styles.line} stroke={`url(#${id}-line)`} />
          <circle cx={endX} cy={endY} r="7" className={styles.end} />
        </g>
        {REVENUE.months.map((month, i) => (
          <text
            key={month}
            x={CHART_DATA.labelX[i]}
            y={H + 26}
            className={styles.month}
            textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}
          >
            {month}
          </text>
        ))}
      </svg>
    </div>
  );
}
