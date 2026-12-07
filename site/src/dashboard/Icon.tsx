import { ICONS, type IconName } from "./icons";
import styles from "./Icon.module.css";

// A Lucide icon (see src/icons.ts): 22 px in the current colour by default; pass a class to set another size or colour.
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `${styles.icon} ${className}` : styles.icon}
      viewBox="0 0 24 24"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}
