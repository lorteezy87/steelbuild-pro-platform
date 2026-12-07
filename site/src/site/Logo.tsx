import { BRAND } from "./content";
import s from "./Logo.module.css";

// SteelBuild Pro's mark (a wide-flange section on a brushed-metal tile, as in the dashboard's top bar), and the name.
export function Logo() {
  return (
    <a className={s.logo} href="#top" aria-label={`${BRAND} home`}>
      <span className={s.tile}>
        <svg className={s.mark} viewBox="0 0 28 28" aria-hidden="true">
          <path d="M6 5h16v4h-6v10h6v4H6v-4h6V9H6Z" className={s.core} />
        </svg>
      </span>
      <span className={s.name}>{BRAND}</span>
    </a>
  );
}
