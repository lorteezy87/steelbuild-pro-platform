import { FOOTER } from "./content";
import { Logo } from "./Logo";
import s from "./Footer.module.css";
import ui from "./ui.module.css";

export function Footer() {
  return (
    <footer className={s.footer}>
      <div className={`${ui.container} ${s.grid}`}>
        <div className={s.brand}>
          <Logo />
          <p className={s.blurb}>{FOOTER.blurb}</p>
        </div>
        {FOOTER.columns.map((col) => (
          <nav key={col.title} className={s.col} aria-label={col.title}>
            <h3 className={s.colTitle}>{col.title}</h3>
            <ul className={s.links}>
              {col.links.map((l) => (
                <li key={l.href}>
                  <a className={s.link} href={l.href}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={`${ui.container} ${s.base}`}>
        <span>{FOOTER.legal}</span>
        <span className={s.legal}>
          {FOOTER.legalLinks.map((l) => (
            <a key={l.href} className={s.link} href={l.href}>
              {l.label}
            </a>
          ))}
        </span>
      </div>
    </footer>
  );
}
