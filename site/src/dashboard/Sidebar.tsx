import { useRef } from "react";
import { SIDEBAR } from "./content";
import { useClock } from "../lib/clock";
import { navCover, navPosition, targetFill, type Moment } from "../lib/timeline";
import { Icon } from "./Icon";
import styles from "./Sidebar.module.css";

// The left column: back, page title, search, the nav (a white pill under the active row) and the revenue target.
// Stop 3 (M4): the pill travels Overview → Deals → Contacts, the rows' text turns ink under it, the target bar fills.
// Row geometry (first row's top, step) comes from the tokens so the pill lands exactly on the rows.
export function Sidebar({ ready }: { ready: boolean }) {
  const pillRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const barRef = useRef<HTMLDivElement>(null);
  const geometry = useRef<{ top: number; step: number } | null>(null);

  useClock(({ t }: Moment) => {
    const pill = pillRef.current;
    const bar = barRef.current;
    if (!pill || !bar) return;
    if (!geometry.current) {
      const css = getComputedStyle(pill);
      geometry.current = {
        top: parseFloat(css.getPropertyValue("--nav-top")),
        step: parseFloat(css.getPropertyValue("--nav-step")),
      };
    }
    const { top, step } = geometry.current;
    const pillTop = top + step * navPosition(t);
    pill.style.top = `${pillTop}px`;
    rowRefs.current.forEach((row, k) => {
      if (!row) return;
      const w = navCover(pillTop, top + step * k, step);
      row.style.setProperty("--cover", String(w));
      row.style.fontWeight = w > 0.5 ? "500" : "400";
    });
    bar.style.width = `${SIDEBAR.target.fillPercent * targetFill(t)}%`;
  }, ready);

  return (
    <>
      <div className={styles.back}>
        <Icon name="back" className={styles.backIcon} />
      </div>
      <div className={styles.title}>
        {SIDEBAR.title[0]}
        <br />
        {SIDEBAR.title[1]}
      </div>
      <div className={styles.search}>
        <Icon name="search" className={styles.searchIcon} />
        {SIDEBAR.search}
      </div>
      <div ref={pillRef} className={styles.pill}>
        <span className={styles.chevron}>
          <Icon name="chev" className={styles.chevronIcon} />
        </span>
      </div>
      {SIDEBAR.nav.map((item, k) => (
        <div
          key={item.label}
          ref={(el) => {
            rowRefs.current[k] = el;
          }}
          className={styles.row}
          style={{ top: `calc(var(--nav-top) + ${k} * var(--nav-step))` }}
        >
          <Icon name={item.icon} />
          <span>{item.label}</span>
          {k > 2 && (
            <span className={styles.add}>
              <Icon name="plus" className={styles.addIcon} />
            </span>
          )}
        </div>
      ))}
      <div className={styles.target}>
        <div className={styles.targetLabel}>{SIDEBAR.target.label}</div>
        <div className={styles.targetValue}>
          <span>{SIDEBAR.target.value}</span> <span className={styles.targetOf}>{SIDEBAR.target.of}</span>
        </div>
        <div className={styles.targetTrack}>
          <div ref={barRef} className={styles.targetBar} />
        </div>
      </div>
    </>
  );
}
