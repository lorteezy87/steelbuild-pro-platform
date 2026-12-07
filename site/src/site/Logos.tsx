import { Icon } from "../dashboard/Icon";
import { LOGOS } from "./content";
import { Reveal } from "./Reveal";
import s from "./Logos.module.css";
import ui from "./ui.module.css";

// The strip under the hero: what sits on the one job record, each with its icon on a small raised key like the
// dashboard's avatars.
export function Logos() {
  return (
    <section className={s.logos} aria-label={LOGOS.title}>
      <div className={ui.container}>
        <Reveal>
          <p className={s.title}>{LOGOS.title}</p>
          <ul className={s.row}>
            {LOGOS.items.map((item) => (
              <li key={item.label} className={s.mark}>
                <span className={s.monogram} aria-hidden="true">
                  <Icon name={item.icon} className={s.icon} />
                </span>
                {item.label}
              </li>
            ))}
          </ul>
        </Reveal>
      </div>
    </section>
  );
}
