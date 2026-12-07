import { Fragment, useRef } from "react";
import { INSIGHTS } from "./content";
import { MATRIX_DOTS } from "../lib/charts";
import { useClock } from "../lib/clock";
import { analyzing, dotRadius, matrixPulse, statusOpacity, word, type Moment } from "../lib/timeline";
import card from "./Card.module.css";
import { Icon } from "./Icon";
import styles from "./Insights.module.css";

// "*18%*" → bold; every word is its own inline block so it can blur, fade and rise on its own
const WORDS = INSIGHTS.text.split(" ").map((w) => (w.startsWith("*") ? { text: w.slice(1, -1), bold: true } : { text: w, bold: false }));

// AI Insights: the insight text, a status line, and a dot matrix with a white cluster. Stop 4 (M5): the insight
// resolves word by word from blur while the matrix pulses; "Analyzing 1,284 deals" blinks, then reads "Updated just
// now".
export function Insights({ ready }: { ready: boolean }) {
  const wordRefs = useRef<(HTMLElement | null)[]>([]);
  const statusRef = useRef<HTMLDivElement>(null);
  const statusTextRef = useRef<HTMLSpanElement>(null);
  const dotRefs = useRef<(SVGCircleElement | null)[]>([]);

  useClock(({ t }: Moment) => {
    wordRefs.current.forEach((el, i) => {
      if (!el) return;
      const w = word(t, i);
      el.style.opacity = String(w.opacity);
      el.style.filter = `blur(${w.blur}px)`;
      el.style.transform = `translateY(${w.rise}px)`;
    });
    if (statusTextRef.current) statusTextRef.current.textContent = analyzing(t) ? INSIGHTS.analyzing : INSIGHTS.updated;
    if (statusRef.current) statusRef.current.style.opacity = String(statusOpacity(t));
    const pulse = matrixPulse(t);
    dotRefs.current.forEach((dot, k) => {
      const d = MATRIX_DOTS[k];
      dot?.setAttribute("r", String(dotRadius(t, d.i, d.j, d.hot, pulse)));
    });
  }, ready);

  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={styles.title}>
        <Icon name="spark" className={styles.spark} />
        {INSIGHTS.title}
      </div>
      <div className={styles.open}>
        <Icon name="chev" className={styles.openIcon} />
      </div>
      <div className={styles.text}>
        {WORDS.map((w, i) => {
          const ref = (el: HTMLElement | null) => {
            wordRefs.current[i] = el;
          };
          return (
            <Fragment key={i}>
              {i > 0 && " "}
              {w.bold ? (
                <b ref={ref} className={`${styles.word} ${styles.bold}`}>
                  {w.text}
                </b>
              ) : (
                <span ref={ref} className={styles.word}>
                  {w.text}
                </span>
              )}
            </Fragment>
          );
        })}
      </div>
      <div ref={statusRef} className={styles.status}>
        <span className={`${card.dot} ${styles.statusDot}`} />
        <span ref={statusTextRef}>{INSIGHTS.analyzing}</span>
      </div>
      <div className={styles.matrix}>
        <svg className={styles.dots} aria-hidden="true">
          {MATRIX_DOTS.map((d, k) => (
            <circle
              key={k}
              ref={(el) => {
                dotRefs.current[k] = el;
              }}
              cx={d.cx}
              cy={d.cy}
              r={d.hot ? 3.4 : 1.4}
              className={d.hot ? (d.light ? styles.hotLight : styles.hot) : styles.idle}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
