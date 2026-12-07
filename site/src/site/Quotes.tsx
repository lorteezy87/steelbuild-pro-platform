import { Icon } from "../dashboard/Icon";
import { QUOTES } from "./content";
import { Reveal } from "./Reveal";
import s from "./Quotes.module.css";
import ui from "./ui.module.css";

// In the field: three glass cards, each with an icon on a raised key, a title, what it does and the small print that
// keeps the claim honest. (The template's customer quotes; SteelBuild Pro shows no quotes until they are real.)
export function Quotes() {
  return (
    <section className={ui.section} id={QUOTES.id}>
      <div className={ui.container}>
        <Reveal className={`${ui.head} ${ui.centered}`}>
          <span className={ui.eyebrow}>{QUOTES.eyebrow}</span>
          <h2 className={ui.h2}>{QUOTES.title}</h2>
        </Reveal>
        <ul className={s.grid}>
          {QUOTES.items.map((item, i) => (
            <Reveal as="li" key={item.title} delay={i * 110} className={`${ui.glass} ${s.card}`}>
              <div>
                <span className={s.avatar} aria-hidden="true">
                  <Icon name={item.icon} className={s.icon} />
                </span>
                <h3 className={s.name}>{item.title}</h3>
                <p className={s.text}>{item.text}</p>
              </div>
              <p className={s.role}>{item.note}</p>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
