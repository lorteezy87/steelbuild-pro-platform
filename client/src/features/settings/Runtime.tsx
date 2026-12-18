import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "wouter";
import { usePrefs } from "@/lib/prefs";
import { isFieldUser, useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import { inQuietHours } from "@shared/prefs";
/** Scale typography, never coordinates. Rem spacing scales naturally; canvas CSS pixels stay 1:1. */
export function pixelTypographyRules(rules: CSSRuleList): string {
  let out = "";
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule) {
      const font = rule.style.getPropertyValue("font-size");
      if (
        /^-?[\d.]+px$/.test(font) &&
        rule.selectorText !== "html" &&
        !rule.selectorText.includes("ks-print")
      ) {
        const line = rule.style.getPropertyValue("line-height");
        out += `${rule.selectorText}{font-size:calc(${font} * var(--ks-text-scale)) !important;${/^[\d.]+px$/.test(line) ? `line-height:calc(${line} * var(--ks-text-scale)) !important;` : ""}}\n`;
      }
    } else if ("cssRules" in rule) {
      const nested = pixelTypographyRules((rule as CSSGroupingRule).cssRules);
      if (rule instanceof CSSMediaRule)
        out += `@media ${rule.conditionText}{${nested}}`;
      else if (rule instanceof CSSSupportsRule)
        out += `@supports ${rule.conditionText}{${nested}}`;
      else out += nested; // flatten layers so these final typography overrides apply
    }
  }
  return out;
}
export function PreferencesRuntime() {
  const { prefs } = usePrefs();
  const { ref } = useRefData();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      "--ks-text-scale",
      String({ s: 0.9, m: 1, l: 1.12, xl: 1.25 }[prefs.appearance.textSize])
    );
    root.dataset.density = prefs.appearance.density;
    root.dataset.highContrast = String(prefs.appearance.highContrast);
    root.dataset.reduceMotion = String(prefs.appearance.reduceMotion);
  }, [prefs.appearance]);
  useEffect(
    () => () => {
      const root = document.documentElement;
      delete root.dataset.density;
      delete root.dataset.highContrast;
      delete root.dataset.reduceMotion;
    },
    []
  );
  useLayoutEffect(() => {
    const style = document.createElement("style");
    style.id = "ks-preference-typography";
    const refresh = () => {
      let css = "";
      for (const sheet of Array.from(document.styleSheets)) {
        if (sheet.ownerNode === style) continue;
        try {
          css += pixelTypographyRules(sheet.cssRules);
        } catch {
          /* cross-origin fonts */
        }
      }
      // Chart labels use presentation attributes/inline px, not utility classes; never target drawing SVGs.
      for (let size = 8; size <= 32; size++)
        css += `.recharts-wrapper [font-size="${size}"],.recharts-wrapper [style*="font-size: ${size}px"]{font-size:calc(${size}px * var(--ks-text-scale)) !important;}`;
      style.textContent = `@media screen{${css}}`;
    };
    refresh();
    document.head.appendChild(style);
    const observer = new MutationObserver(records => {
      if (
        records.some(
          r =>
            r.target !== style &&
            r.target.parentNode !== style &&
            !Array.from(r.addedNodes).includes(style)
        )
      )
        refresh();
    });
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      style.remove();
      document.documentElement.style.removeProperty("--ks-text-scale");
    };
  }, []);
  useEffect(() => {
    const apply = () => {
      const hhmm = new Intl.DateTimeFormat("en-GB", {
        ...(prefs.formats.timeZone ? { timeZone: prefs.formats.timeZone } : {}),
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date());
      document.documentElement.dataset.quietHours = String(
        inQuietHours(prefs, hhmm)
      );
    };
    apply();
    const interval = window.setInterval(apply, 30_000);
    return () => {
      window.clearInterval(interval);
      delete document.documentElement.dataset.quietHours;
    };
  }, [prefs, ref?.org.timezone]);
  return <StartPage />;
}
function StartPage() {
  const { prefs, loaded } = usePrefs();
  const { ref } = useRefData();
  const [path, navigate] = useLocation();
  const firstPath = useRef(path);
  const done = useRef(false);
  const start = prefs.home.startPage;
  const choices = trpc.prefs.homeChoices.useQuery(undefined, {
    enabled: loaded && firstPath.current === "/" && start !== "/",
    staleTime: 60_000,
  });
  useEffect(() => {
    if (done.current || !loaded || !ref) return;
    if (firstPath.current !== "/" || path !== "/") {
      done.current = true;
      return;
    }
    const key = `sbp.start-page:${ref.me.id}`;
    try {
      if (sessionStorage.getItem(key)) {
        done.current = true;
        return;
      }
    } catch {
      /* in-memory once */
    }
    if (start !== "/" && !choices.data && !choices.error) return;
    done.current = true;
    try {
      sessionStorage.setItem(key, "1");
    } catch {
      /* in-memory once */
    }
    const full =
      ref.me.isAdmin || ["full", "team_member"].includes(ref.me.accessType);
    const valid =
      start === "/my-work" || start === "/field"
        ? full
        : choices.data?.jobs.some(j => start === `/jobs/${j.id}`) ||
          (full &&
            choices.data?.dashboards.some(
              b => start === `/dashboards/${b.id}`
            ));
    if (start !== "/" && valid) navigate(start, { replace: true });
    // A field seat on the default start page lands on Today, not the office portfolio.
    else if (start === "/" && isFieldUser(ref))
      navigate("/field", { replace: true });
  }, [loaded, ref, path, start, choices.data, choices.error, navigate]);
  return null;
}
