import { useRef } from "react";
import { TOP_BAR } from "./content";
import { useClock } from "../lib/clock";
import { clockRoll, focusMode, presencePing, PING_REACH, type Moment } from "../lib/timeline";
import { Icon } from "./Icon";
import styles from "./TopBar.module.css";

// The device frame and its top bar: logo, date, clock, presence, Focus mode, Today / This week, search and alerts.
// Stop 5 (M6): the clock rolls 09:15 → 09:16, Focus mode switches on, the presence dot pings.
export function TopBar({ ready }: { ready: boolean }) {
  const clockRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const focusRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);

  useClock(({ t }: Moment) => {
    const clock = clockRef.current;
    const dot = dotRef.current;
    const focus = focusRef.current;
    const fill = fillRef.current;
    if (!clock || !dot || !focus || !fill) return;
    const roll = clockRoll(t);
    clock.textContent = roll.next ? TOP_BAR.nextTime : TOP_BAR.time;
    clock.style.filter = `blur(${roll.blur}px)`;
    clock.style.opacity = String(roll.opacity);
    const f = focusMode(t);
    fill.style.opacity = String(f.fill);
    focus.dataset.on = String(f.on);
    focus.style.transform = `scale(${f.scale})`;
    const pg = presencePing(t);
    dot.style.setProperty("--ping-spread", `${pg * PING_REACH}px`);
    dot.style.setProperty("--ping-alpha", String(0.35 * (1 - pg)));
  }, ready);

  return (
    <div className={styles.frame}>
      <div className={styles.bar}>
        <div className={styles.logo}>
          <svg className={styles.mark} viewBox="0 0 28 28" aria-hidden="true">
            {/* SteelBuild Pro's mark: a wide-flange section */}
            <path d="M6 5h16v4h-6v10h6v4H6v-4h6V9H6Z" className={styles.core} />
          </svg>
        </div>
        <div className={styles.date}>
          <div className={styles.day}>{TOP_BAR.day}</div>
          <div className={styles.dateLine}>{TOP_BAR.date}</div>
        </div>
        <div ref={clockRef} className={styles.clock}>
          {TOP_BAR.time}
        </div>
        <div className={styles.divider} />
        <div className={`${styles.pill} ${styles.presence}`}>
          <span ref={dotRef} className={styles.online} />
          {TOP_BAR.user}
        </div>
        <div ref={focusRef} className={`${styles.pill} ${styles.focus}`}>
          <span ref={fillRef} className={styles.focusFill} />
          <span className={styles.focusLabel}>{TOP_BAR.focus}</span>
        </div>
        <div className={`${styles.pill} ${styles.today}`}>{TOP_BAR.today}</div>
        <div className={`${styles.pill} ${styles.week}`}>{TOP_BAR.week}</div>
        <div className={styles.buttons}>
          <div className={styles.round}>
            <Icon name="search" className={styles.roundIcon} />
          </div>
          <div className={styles.round}>
            <Icon name="bell" className={styles.roundIcon} />
          </div>
        </div>
      </div>
    </div>
  );
}
