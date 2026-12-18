import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CERT_KINDS,
  JHA_TEMPLATES,
  PERMITS,
  PPE_ITEMS,
  TOOLBOX_TOPICS,
} from "@shared/safety";
import { translate } from "@/lib/i18n";
import { ES } from "./es";
import { JHA_TEMPLATES_ES, TOOLBOX_TOPICS_ES } from "./safety-es";

const ROOT = join(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}
/** Every literal passed to t(): the first argument, and both arms when it is a ternary. */
function literals(src: string) {
  const out: string[] = [];
  for (const m of src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g))
    out.push(JSON.parse(`"${m[1]}"`));
  for (const m of src.matchAll(
    /\bt\(\s*[^"(),]+\?\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g
  ))
    out.push(JSON.parse(`"${m[1]}"`), JSON.parse(`"${m[2]}"`));
  return out;
}
const placeholders = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

describe("Spanish field screens", () => {
  const files = sources(ROOT).filter(f =>
    readFileSync(f, "utf8").includes('from "@/lib/i18n"')
  );
  const strings = [
    ...new Set(files.flatMap(f => literals(readFileSync(f, "utf8")))),
  ];

  it("finds the wrapped screens", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(strings.length).toBeGreaterThan(300);
  });

  it("has Spanish for every t() string", () => {
    expect(strings.filter(s => !(s in ES))).toEqual([]);
  });

  it("keeps the same {placeholders} in each entry", () => {
    const bad = Object.entries(ES).filter(
      ([en, es]) => placeholders(en).join() !== placeholders(es).join()
    );
    expect(bad).toEqual([]);
  });

  it("covers PPE, permits, card kinds and the safety templates", () => {
    const needed = [...PPE_ITEMS, ...PERMITS, ...CERT_KINDS.map(k => k.label)];
    expect(needed.filter(s => !(s in ES))).toEqual([]);
    expect(JHA_TEMPLATES.filter(t => !JHA_TEMPLATES_ES[t.key])).toEqual([]);
    expect(TOOLBOX_TOPICS.filter(t => !TOOLBOX_TOPICS_ES[t.key])).toEqual([]);
    for (const t of JHA_TEMPLATES)
      expect(JHA_TEMPLATES_ES[t.key].steps).toHaveLength(t.steps.length);
  });

  it("fills placeholders and falls back to English", () => {
    expect(translate("Load {n}", { n: 4 }, "es")).toBe("Carga 4");
    expect(translate("Load {n}", { n: 4 }, "en")).toBe("Load 4");
    expect(translate("Not in the dictionary", undefined, "es")).toBe(
      "Not in the dictionary"
    );
  });
});
