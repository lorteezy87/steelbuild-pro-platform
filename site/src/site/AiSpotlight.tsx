import { Beam } from "./Beam";
import { AI } from "./content";
import { CardTile } from "./CardTile";
import { GlowButton } from "./glow/GlowButton";
import { Reveal } from "./Reveal";
import s from "./AiSpotlight.module.css";
import ui from "./ui.module.css";

// Haelith AI: a large glass panel under its own beam. The copy, three numbers and the glow button on the left; on the
// right the AI Insights card resolves word by word while its dot matrix pulses.
export function AiSpotlight() {
  return (
    <section className={ui.section} id={AI.id}>
      <div className={ui.container}>
        <Reveal className={`${ui.glass} ${s.panel}`}>
          <Beam x={0.72} land={0.9} strength={0.9} />
          <div className={s.copy}>
            <span className={ui.eyebrow}>{AI.eyebrow}</span>
            <h2 className={ui.h2}>{AI.title}</h2>
            <p className={ui.lead}>{AI.lead}</p>
            <ul className={s.points}>
              {AI.points.map((p) => (
                <li key={p.value} className={s.point}>
                  <span className={s.value}>{p.value}</span>
                  <span className={s.label}>{p.label}</span>
                </li>
              ))}
            </ul>
            <div className={s.cta}>
              <GlowButton label={AI.cta.label} href={AI.cta.href} size="md" offset={0.25} />
            </div>
          </div>
          <div className={s.card}>
            <CardTile name={AI.card.name} play={AI.card.play} label={AI.card.label} />
          </div>
        </Reveal>
      </div>
    </section>
  );
}
