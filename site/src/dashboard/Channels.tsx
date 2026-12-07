import { useRef } from "react";
import { CHANNELS } from "./content";
import { useClock } from "../lib/clock";
import { barsFill, type Moment } from "../lib/timeline";
import card from "./Card.module.css";
import styles from "./Channels.module.css";
import { Icon } from "./Icon";

const TONES = [styles.email, styles.calls, styles.messengers];

// Replies by channel: the email share large, then a bar per channel. Stop 6 (M7): the bars fill and the email share
// counts up.
export function Channels({ ready }: { ready: boolean }) {
  const leadRef = useRef<HTMLSpanElement>(null);
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);

  useClock(({ t }: Moment) => {
    const b = barsFill(t);
    barRefs.current.forEach((bar, k) => {
      if (bar) bar.style.width = `${CHANNELS.rows[k].share * 100 * b}%`;
    });
    if (leadRef.current) leadRef.current.textContent = String(Math.round(CHANNELS.lead.value * b));
  }, ready);

  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={card.title}>{CHANNELS.title}</div>
      <div className={styles.lead}>
        <span ref={leadRef}>{CHANNELS.lead.value}</span>
        <span className={styles.unit}>{CHANNELS.lead.unit}</span>{" "}
        <span className={`${card.sub} ${styles.leadLabel}`}>{CHANNELS.lead.label}</span>
      </div>
      {CHANNELS.rows.map((row, k) => (
        <div key={row.label} className={styles.channel} style={{ top: `calc(var(--ch-row-top) + ${k} * var(--ch-step))` }}>
          <div className={styles.head}>
            <Icon name={row.icon} className={styles.icon} />
            {row.label}
            <span className={styles.share}>{`${Math.round(row.share * 100)}%`}</span>
          </div>
          <div className={styles.track}>
            <div
              ref={(el) => {
                barRefs.current[k] = el;
              }}
              className={`${styles.bar} ${TONES[k]}`}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
