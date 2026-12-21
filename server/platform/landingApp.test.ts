import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LANDING_SCRIPT,
  LANDING_STYLE,
  landingAppPage,
  landingAppPolicy,
} from "./landingApp";

const publicDir = join(__dirname, "../../client/public");

describe("the parallax front page shell", () => {
  it("points at a bundle that is in the repository", () => {
    for (const file of [
      LANDING_SCRIPT,
      LANDING_STYLE,
      "/site/landing/icon.png",
    ])
      expect(existsSync(join(publicDir, file))).toBe(true);
    const html = landingAppPage({});
    expect(html).toContain(`src="${LANDING_SCRIPT}"`);
    expect(html).toContain(`href="${LANDING_STYLE}"`);
    expect(html).toContain('<div id="root"></div>');
  });

  it("loads nothing from another origin", () => {
    const html = landingAppPage({ origin: "https://example.test" });
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g))
      expect(url).toMatch(/^(\/|https:\/\/example\.test\/)/);
    expect(landingAppPolicy).toContain("default-src 'none'");
    expect(landingAppPolicy).toContain("script-src 'self';");
    expect(landingAppPolicy).not.toMatch(/unsafe-eval|https?:/);
  });

  it("keeps the canonical address and link preview", () => {
    const html = landingAppPage({
      origin: "https://pilot.example.test",
      canonicalOrigin: "https://example.test",
    });
    expect(html).toContain(
      '<link rel="canonical" href="https://example.test/">'
    );
    expect(html).toContain(
      'property="og:image" content="https://example.test/'
    );
    expect(html).not.toContain("noindex");
  });

  it("escapes the address", () => {
    expect(landingAppPage({ origin: 'https://a"b' })).not.toContain('a"b');
  });
});
