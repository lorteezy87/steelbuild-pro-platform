import { DEALS, initials } from "./content";
import card from "./Card.module.css";
import styles from "./Deals.module.css";

// Active deals: four rows, each with the company's initials, its stage and value, and a status chip ("On track": a white dot;
// "At risk": a white-ringed chip with a hollow dot). It doesn't move; the camera passes over it.
export function Deals() {
  return (
    <div className={`${card.card} ${styles.card}`}>
      <div className={card.title}>{DEALS.title}</div>
      <div className={card.meta}>{DEALS.count}</div>
      {DEALS.rows.map((row, k) => (
        <div key={row.name} className={styles.row} style={{ top: `calc(var(--deal-top) + ${k} * var(--deal-step))` }}>
          <div className={styles.avatar}>{initials(row.name)}</div>
          <div className={styles.text}>
            <div>{row.name}</div>
            <div className={`${card.sub} ${styles.meta}`}>
              {`${row.stage} · ${row.value}`}
            </div>
          </div>
          <span className={styles.status} data-status={row.status}>
            <span className={`${card.dot} ${row.status === "track" ? styles.track : styles.risk}`} />
            {DEALS.statusLabel[row.status]}
          </span>
        </div>
      ))}
    </div>
  );
}
