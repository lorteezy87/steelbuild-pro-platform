import { STATS } from "./content";
import { Reveal } from "./Reveal";
import s from "./Stats.module.css";
import ui from "./ui.module.css";

// Four numbers in a glass strip, in haelith's light display type.
export function Stats() {
  return (
    <section className={ui.section} aria-label="Haelith in numbers">
      <div className={ui.container}>
        <Reveal>
          <ul className={`${ui.glass} ${s.strip}`}>
            {STATS.map((stat) => (
              <li key={stat.label} className={s.stat}>
                <span className={s.value}>{stat.value}</span>
                <span className={s.label}>{stat.label}</span>
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
