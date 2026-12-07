import { CardTile } from "./CardTile";
import { FEATURES, FEATURE_CARD_SIZE } from "./content";
import { Reveal } from "./Reveal";
import s from "./Features.module.css";
import ui from "./ui.module.css";

// Product: four of the dashboard's cards, the real components at one shared size, each playing its own moment of
// the dashboard's timeline as it scrolls into view, with a caption under it.
export function Features() {
  return (
    <section className={ui.section} id={FEATURES.id}>
      <div className={ui.container}>
        <Reveal className={`${ui.head} ${ui.centered}`}>
          <span className={ui.eyebrow}>{FEATURES.eyebrow}</span>
          <h2 className={ui.h2}>{FEATURES.title}</h2>
          <p className={ui.lead}>{FEATURES.lead}</p>
        </Reveal>
        <ul className={s.grid}>
          {FEATURES.tiles.map((tile, i) => (
            <Reveal as="li" key={tile.key} delay={(i % 2) * 120} className={s.tile}>
              <CardTile name={tile.card} play={tile.play} label={tile.title} size={FEATURE_CARD_SIZE} />
              <div className={s.copy}>
                <h3 className={s.title}>{tile.title}</h3>
                <p className={s.text}>{tile.text}</p>
              </div>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
