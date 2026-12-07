import { Beam } from "./Beam";
import { HERO } from "./content";
import { GlowButton } from "./glow/GlowButton";
import { DashboardCrop } from "./DashboardCrop";
import { Reveal } from "./Reveal";
import s from "./Hero.module.css";
import ui from "./ui.module.css";

// The hero: a light beam falls on the headline and two buttons, and under them the whole haelith dashboard in its
// device frame comes alive once (the gauge fills, the numbers count up, the insight resolves, the lines draw in).
export function Hero() {
  return (
    <section className={s.hero} id="top">
      <Beam x={0.5} land={0.42} strength={1.15} />
      <div className={`${ui.container} ${s.inner}`}>
        <Reveal>
          <h1 className={s.title}>
            {HERO.title.map((line) => (
              <span key={line} className={s.line}>
                {line}{" "}
              </span>
            ))}
          </h1>
        </Reveal>
        <Reveal delay={160}>
          <p className={s.lead}>{HERO.lead}</p>
        </Reveal>
        <Reveal delay={240} className={s.actionsWrap}>
          <div className={`${ui.actions} ${s.actions}`}>
            <GlowButton label={HERO.primary.label} href={HERO.primary.href} size="lg" />
            <a className={`${ui.ghost} ${ui.ghostLg}`} href={HERO.secondary.href}>
              {HERO.secondary.label}
            </a>
          </div>
          <p className={s.note}>{HERO.note}</p>
        </Reveal>
        <Reveal delay={360} className={s.film}>
          <div className={s.glow} aria-hidden="true" />
          <DashboardCrop
            box={HERO.dashboard.box}
            label={HERO.dashboard.label}
            play={HERO.dashboard.play}
            speed={HERO.dashboard.speed}
            threshold={0.1}
            bare
          />
        </Reveal>
      </div>
    </section>
  );
}
