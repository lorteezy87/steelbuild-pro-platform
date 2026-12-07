import { useRef } from "react";
import { KPIS } from "./content";
import { useClock } from "../lib/clock";
import { kpiCount, type Moment } from "../lib/timeline";
import card from "./Card.module.css";
import { Icon } from "./Icon";
import styles from "./Kpis.module.css";

const COUNTERS = [KPIS.touchpoints, KPIS.health, KPIS.reply];

// The KPI card: automated touchpoints large, pipeline health (white) and first reply below a rule.
// Stop 2 (M3): all three count up from zero together.
export function Kpis({ ready }: { ready: boolean }) {
  const valueRefs = useRef<(HTMLElement | null)[]>([]);
  const at = (k: number) => (el: HTMLElement | null) => {
    valueRefs.current[k] = el;
  };

  useClock(({ t }: Moment) => {
    const k = kpiCount(t);
    COUNTERS.forEach((counter, i) => {
      const el = valueRefs.current[i];
      if (el) el.textContent = (counter.value * k).toFixed(1) + counter.unit;
    });
  }, ready);

  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={`${card.pill} ${styles.link}`}>
        {`${KPIS.link} `}
        <Icon name="arrow" className={styles.linkIcon} />
      </div>
      <div className={styles.lead}>
        <div ref={at(0)} className={styles.leadValue}>
          {KPIS.touchpoints.value + KPIS.touchpoints.unit}
        </div>
        <div className={`${card.sub} ${styles.label} ${styles.leadLabel}`}>{KPIS.touchpoints.label}</div>
      </div>
      <div className={styles.rule} />
      {[KPIS.health, KPIS.reply].map((row, i) => (
        <div key={row.label} className={`${styles.row} ${i === 0 ? styles.row1 : styles.row2}`}>
          <span className={`${card.sub} ${styles.label}`}>{row.label}</span>
          <span ref={at(i + 1)} className={`${styles.value} ${i === 0 ? styles.health : ""}`}>
            {row.value + row.unit}
          </span>
        </div>
      ))}
    </div>
  );
}
