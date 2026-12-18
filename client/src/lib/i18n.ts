import {
  createElement,
  Fragment,
  type ReactNode,
  useEffect,
  useSyncExternalStore,
} from "react";
import { ES } from "@/locales/es";
import { getPrefs, hasPrefsSnapshot, subscribePrefs } from "./prefs";

/**
 * Screen language for the field screens. Strings are written in English in the code and wrapped in t(); the
 * Spanish text is looked up by that English text in locales/es.ts. Anything without a Spanish entry stays in
 * English, so a missed string is readable, never blank. {name} placeholders are filled from vars.
 *
 * The choice is a personal setting (formats.language). It is mirrored to this device so the offline page,
 * which runs without the signed-in app, opens in the same language.
 */
export type Lang = "en" | "es";
const DEVICE_KEY = "sbp.lang";

export function currentLang(): Lang {
  if (hasPrefsSnapshot()) return getPrefs().formats.language;
  try {
    return localStorage.getItem(DEVICE_KEY) === "es" ? "es" : "en";
  } catch {
    return "en";
  }
}

/** Set the device copy directly (the offline page has no signed-in settings to save to). */
export function setDeviceLang(lang: Lang) {
  try {
    localStorage.setItem(DEVICE_KEY, lang);
  } catch {
    /* ignore */
  }
}

export type Vars = Record<string, string | number>;
export function translate(
  text: string,
  vars?: Vars,
  lang: Lang = currentLang()
) {
  const out = lang === "es" ? (ES[text] ?? text) : text;
  return vars
    ? out.replace(/\{(\w+)\}/g, (m, k: string) =>
        k in vars ? String(vars[k]) : m
      )
    : out;
}
/** For code outside React (toasts, plain helpers). Components use useT() so they re-render on a switch. */
export const t = (text: string, vars?: Vars) => translate(text, vars);

export function useLang(): Lang {
  useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);
  return currentLang();
}
export function useT() {
  const lang = useLang();
  return (text: string, vars?: Vars) => translate(text, vars, lang);
}

/**
 * Remounts the app when the language changes, so plain t() calls (sub-components, option maps) pick it up
 * without each one subscribing. A switch is rare and deliberate, so losing open-form state on it is fine.
 */
export function LangScope({ children }: { children: ReactNode }) {
  const lang = useLang();
  // Mirror to this device so the offline page opens in the same language.
  useEffect(() => setDeviceLang(lang), [lang]);
  return createElement(Fragment, { key: lang }, children);
}
