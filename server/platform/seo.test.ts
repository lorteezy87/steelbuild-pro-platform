import { describe, expect, it } from "vitest";
import { landingPage } from "./landing";
import {
  canonicalHost,
  PRIVATE_ROBOTS,
  robotsTxt,
  sitemapXml,
  structuredData,
} from "./seo";

const env = {
  PLATFORM_HOST: "start.steelbuild-pro.com",
  PLATFORM_ALIASES: "steelbuild-pro.com, www.steelbuild-pro.com",
};

describe("what search engines are told", () => {
  it("names the bare domain as the real address, unless one of our hosts is chosen", () => {
    expect(canonicalHost(env)).toBe("steelbuild-pro.com");
    expect(
      canonicalHost({ ...env, SITE_CANONICAL_HOST: "www.steelbuild-pro.com" })
    ).toBe("www.steelbuild-pro.com");
    // A host that is not ours is ignored.
    expect(canonicalHost({ ...env, SITE_CANONICAL_HOST: "evil.example" })).toBe(
      "steelbuild-pro.com"
    );
    expect(canonicalHost({})).toBeNull();
  });

  it("lets crawlers read the public site and keeps them out of sign-in, signup, the API and every workspace", () => {
    const robots = robotsTxt("https://steelbuild-pro.com");
    expect(robots).toContain("Allow: /");
    for (const path of ["/api/", "/signin", "/signup"])
      expect(robots).toContain(`Disallow: ${path}`);
    expect(robots).toContain("Sitemap: https://steelbuild-pro.com/sitemap.xml");
    expect(PRIVATE_ROBOTS).toBe("User-agent: *\nDisallow: /\n");
  });

  it("lists the front page in the sitemap", () => {
    expect(sitemapXml("https://steelbuild-pro.com")).toContain(
      "<loc>https://steelbuild-pro.com/</loc>"
    );
  });

  it("describes the product as data that cannot break out of its block", () => {
    const json = structuredData({
      origin: "https://steelbuild-pro.com",
      description: "d",
      contactEmail: "a@b.test",
      faqs: [{ question: "Q </script><b>", answer: "A" }],
    });
    expect(json).not.toContain("<");
    const types = JSON.parse(json)["@graph"].map(
      (n: { "@type": string }) => n["@type"]
    );
    expect(types).toEqual([
      "Organization",
      "WebSite",
      "SoftwareApplication",
      "FAQPage",
    ]);
  });

  it("puts the canonical address and the questions on the front page", () => {
    const html = landingPage({
      signupOpen: true,
      needsCode: false,
      trialDays: 14,
      contactEmail: "hello@example.test",
      origin: "https://www.steelbuild-pro.com",
      canonicalOrigin: "https://steelbuild-pro.com",
    });
    expect(html).toContain(
      '<link rel="canonical" href="https://steelbuild-pro.com/">'
    );
    expect(html).toContain('content="https://steelbuild-pro.com/site/og.jpg"');
    const data = JSON.parse(
      /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]
    );
    const faq = data["@graph"].find(
      (n: { "@type": string }) => n["@type"] === "FAQPage"
    );
    expect(faq.mainEntity).toHaveLength(7);
    expect(faq.mainEntity[0].name).toBe("Is it for erectors or fabricators?");
    // Answers are plain text: no markup carried over from the page.
    expect(JSON.stringify(faq)).not.toMatch(/\\u003c|<a /);
    expect(html).not.toContain('alt=""');
  });
});
