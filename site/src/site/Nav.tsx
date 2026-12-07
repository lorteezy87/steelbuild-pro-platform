import { NAV } from "./content";
import { GlowButton } from "./glow/GlowButton";
import { Logo } from "./Logo";
import s from "./Nav.module.css";

// A floating glass bar: the logo, the page's sections, Sign in and a small glow button.
export function Nav() {
  return (
    <header className={s.wrap}>
      <nav className={s.bar} aria-label="Main">
        <Logo />
        <ul className={s.links}>
          {NAV.links.map((l) => (
            <li key={l.href}>
              <a className={s.link} href={l.href}>
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className={s.end}>
          <a className={s.signIn} href={NAV.signIn.href}>
            {NAV.signIn.label}
          </a>
          <GlowButton label={NAV.cta.label} href={NAV.cta.href} size="sm" offset={0.5} />
        </div>
      </nav>
    </header>
  );
}
