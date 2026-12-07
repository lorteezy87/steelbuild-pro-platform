import { Beam } from "./Beam";
import { FINAL } from "./content";
import { GlowButton } from "./glow/GlowButton";
import { Reveal } from "./Reveal";
import s from "./FinalCta.module.css";
import ui from "./ui.module.css";

// The last call: a big headline under a beam, and the large glow button.
export function FinalCta() {
  return (
    <section className={`${ui.section} ${s.final}`} id="start">
      <div className={s.light}>
        <Beam x={0.5} land={0.85} strength={1.1} />
      </div>
      <div className={`${ui.container} ${s.inner}`}>
        <Reveal>
          <h2 className={`${ui.h2} ${s.title}`}>
            {FINAL.title.map((line) => (
              <span key={line} className={s.line}>
                {line}{" "}
              </span>
            ))}
          </h2>
          <p className={`${ui.lead} ${s.lead}`}>{FINAL.lead}</p>
          <div className={`${ui.actions} ${s.actions}`}>
            <GlowButton label={FINAL.primary.label} href={FINAL.primary.href} size="lg" offset={0.15} />
            <a className={`${ui.ghost} ${ui.ghostLg}`} href={FINAL.secondary.href}>
              {FINAL.secondary.label}
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
