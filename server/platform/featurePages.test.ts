import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURE_LINKS } from "./featureLinks";
import { FEATURE_PAGES, renderFeaturePage } from "./featurePages";
import { landingPage } from "./landing";
import { sitemapXml } from "./seo";

const options = {
  signupOpen: true,
  needsCode: true,
  trialDays: 14,
  contactEmail: "hello@example.test",
  origin: "https://www.example.test",
  canonicalOrigin: "https://example.test",
};

describe("the public feature pages", () => {
  it("has one page for every link, each with its own address, title and description", () => {
    expect(FEATURE_PAGES.map(p => p.path)).toEqual(
      FEATURE_LINKS.map(l => l.href)
    );
    expect(new Set(FEATURE_PAGES.map(p => p.title)).size).toBe(
      FEATURE_PAGES.length
    );
    for (const page of FEATURE_PAGES) {
      expect(page.path).toMatch(/^\/[a-z-]+$/);
      expect(page.title.length).toBeLessThanOrEqual(85);
      expect(page.description.length).toBeLessThanOrEqual(190);
    }
  });

  it.each(FEATURE_PAGES.map(p => [p.path, p] as const))(
    "%s runs no script, loads nothing from elsewhere and names its canonical address",
    (_path, page) => {
      const html = renderFeaturePage(page, options);
      expect(html.match(/<script/gi)).toHaveLength(1);
      expect(html).toContain('<script type="application/ld+json">');
      expect(html).not.toMatch(/javascript:|\son[a-z]+=/i);
      expect(html).toContain(
        `<link rel="canonical" href="https://example.test${page.path}">`
      );
      for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g))
        expect(url).toMatch(/^(\/|#|mailto:|https:\/\/example\.test\/)/);
      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html).not.toContain("noindex");
      // The structured data carries the page's own questions.
      const data = JSON.parse(
        /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]
      );
      const faq = data["@graph"].find(
        (n: { "@type": string }) => n["@type"] === "FAQPage"
      );
      expect(faq.mainEntity).toHaveLength(page.faqs.length);
      if (page.shot)
        expect(
          existsSync(
            join("client/public/site/screens", `${page.shot.file}.webp`)
          )
        ).toBe(true);
    }
  );

  it("ends with the same access wording as the front page", () => {
    const html = renderFeaturePage(FEATURE_PAGES[0], options);
    expect(html).toContain("Ask for access");
    expect(html).toContain(
      "We are bringing steel contractors on a few at a time."
    );
    const open = renderFeaturePage(FEATURE_PAGES[0], {
      ...options,
      needsCode: false,
    });
    expect(open).toContain('href="/signup">Start a 14-day trial');
  });

  it("is linked from the front page and listed in the sitemap", () => {
    const front = landingPage(options);
    const map = sitemapXml("https://example.test");
    for (const link of FEATURE_LINKS) {
      expect(front).toContain(`href="${link.href}"`);
      expect(map).toContain(`<loc>https://example.test${link.href}</loc>`);
    }
  });
});
