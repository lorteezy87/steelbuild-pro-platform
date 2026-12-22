import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LIST_PRICES } from "./landing";
import {
  LANDING_FAQS,
  LANDING_SCRIPT,
  LANDING_STYLE,
  landingAppPage,
  landingAppPolicy,
} from "./landingApp";

const publicDir = join(__dirname, "../../client/public");
const contactEmail = "hello@example.test";

describe("the parallax front page shell", () => {
  it("points at a bundle that is in the repository", () => {
    for (const file of [
      LANDING_SCRIPT,
      LANDING_STYLE,
      "/site/landing/icon.png",
    ])
      expect(existsSync(join(publicDir, file))).toBe(true);
    const html = landingAppPage({ contactEmail });
    expect(html).toContain(`src="${LANDING_SCRIPT}"`);
    expect(html).toContain(`href="${LANDING_STYLE}"`);
    expect(html).toContain('<div id="root"></div>');
  });

  it("loads nothing from another origin", () => {
    const html = landingAppPage({
      origin: "https://example.test",
      contactEmail,
    });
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
      contactEmail,
    });
    expect(html).toContain(
      '<link rel="canonical" href="https://example.test/">'
    );
    expect(html).toContain(
      'property="og:image" content="https://example.test/'
    );
    expect(html).not.toContain("noindex");
  });

  // scripts/nightly-live.mjs looks for this block on the live site every night.
  it("describes the product, price and questions to search engines as the page shows them", () => {
    const html = landingAppPage({
      origin: "https://pilot.example.test",
      canonicalOrigin: "https://example.test",
      contactEmail,
    });
    const block = html.match(
      /<script type="application\/ld\+json">([^<]+)<\/script>/
    );
    const graph: { "@type": string; [key: string]: any }[] = JSON.parse(
      block![1]
    )["@graph"];
    const part = (type: string) => graph.find(g => g["@type"] === type)!;
    expect(part("Organization").email).toBe(contactEmail);
    expect(part("Product").url).toBe("https://example.test/");
    expect(part("FAQPage").mainEntity).toHaveLength(LANDING_FAQS.length);

    const bundle = readFileSync(join(publicDir, LANDING_SCRIPT), "utf8");
    for (const f of LANDING_FAQS)
      expect(bundle).toContain(`q:"${f.question}",a:"${f.answer}"`);
    expect(bundle.match(/\{q:"/g)).toHaveLength(LANDING_FAQS.length);
    expect(bundle).toContain(`PRO · $${LIST_PRICES.pro.month}/MO`);
  });

  it("escapes the address", () => {
    expect(
      landingAppPage({ origin: 'https://a"b', contactEmail })
    ).not.toContain('a"b');
  });
});
