import { PRICING } from "./content";
import { GlowButton } from "./glow/GlowButton";
import { Reveal } from "./Reveal";
import s from "./Pricing.module.css";
import ui from "./ui.module.css";

/** a small check, drawn like the dashboard's Lucide icons (stroke 1.6) */
function Check() {
  return (
    <svg className={s.check} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

// Three glass plans; the featured one is lit a little warmer and carries the glow button.
export function Pricing() {
  return (
    <section className={ui.section} id={PRICING.id}>
      <div className={ui.container}>
        <Reveal className={`${ui.head} ${ui.centered}`}>
          <span className={ui.eyebrow}>{PRICING.eyebrow}</span>
          <h2 className={ui.h2}>{PRICING.title}</h2>
          <p className={ui.lead}>{PRICING.note}</p>
        </Reveal>
        <ul className={s.grid}>
          {PRICING.plans.map((plan, i) => (
            <Reveal
              as="li"
              key={plan.name}
              delay={i * 110}
              className={`${ui.glass} ${s.plan} ${plan.featured ? s.featured : ""}`}
            >
              <div className={s.top}>
                <h3 className={s.name}>{plan.name}</h3>
                {plan.featured && <span className={s.badge}>{PRICING.badge}</span>}
              </div>
              <p className={s.price}>
                <span className={s.amount}>{plan.price}</span>
                {plan.per && <span className={s.per}>{plan.per}</span>}
              </p>
              <p className={s.blurb}>{plan.blurb}</p>
              <ul className={s.features}>
                {plan.features.map((f) => (
                  <li key={f} className={s.feature}>
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
              <div className={s.cta}>
                {plan.featured ? (
                  <GlowButton label={plan.cta.label} href={plan.cta.href} size="md" offset={0.6} />
                ) : (
                  <a className={ui.ghost} href={plan.cta.href}>
                    {plan.cta.label}
                  </a>
                )}
              </div>
            </Reveal>
          ))}
        </ul>
      </div>
    </section>
  );
}
