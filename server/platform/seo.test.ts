import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { landingPage, LIST_PRICES } from "./landing";
import {
  canonicalHost,
  HOME_DESCRIPTION,
  HOME_TITLE,
  PRIVATE_ROBOTS,
  robotsTxt,
  sitemapXml,
  SOCIAL_IMAGE_ALT,
  SOCIAL_IMAGE_PATH,
  structuredData,
  wwwRedirect,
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

  it("moves www pages to the bare domain and leaves everything else alone", () => {
    const go = (host: string, method: string, url: string) =>
      wwwRedirect(host, method, url, env);
    expect(go("www.steelbuild-pro.com", "GET", "/")).toBe(
      "https://steelbuild-pro.com/"
    );
    expect(go("WWW.steelbuild-pro.com", "HEAD", "/legal/terms?x=1")).toBe(
      "https://steelbuild-pro.com/legal/terms?x=1"
    );
    // Not the canonical host itself, the sign-in host, a company, or someone else's www.
    for (const host of [
      "steelbuild-pro.com",
      "start.steelbuild-pro.com",
      "fmsteel.steelbuild-pro.com",
      "www.evil.example",
    ])
      expect(go(host, "GET", "/")).toBeNull();
    // Never the API, a form post, or a path that could point off-site.
    expect(go("www.steelbuild-pro.com", "GET", "/api/health")).toBeNull();
    expect(go("www.steelbuild-pro.com", "POST", "/signup")).toBeNull();
    expect(go("www.steelbuild-pro.com", "GET", "//evil.example")).toBeNull();
  });

  it("preserves the front page and all five public feature pages in the sitemap", () => {
    const sitemap = sitemapXml("https://steelbuild-pro.com");
    expect(sitemap.match(/<loc>/g)).toHaveLength(6);
    for (const path of [
      "/",
      "/steel-erection-daily-reports",
      "/crane-lift-plans",
      "/steel-erection-look-ahead-schedule",
      "/steel-subcontractor-pay-applications",
      "/ironworker-crew-timesheets",
    ])
      expect(sitemap).toContain(`<loc>https://steelbuild-pro.com${path}</loc>`);
    expect(sitemap).not.toMatch(/signin|signup|\/api\/|#/);
  });

  it("describes the product as data that cannot break out of its block", () => {
    const json = structuredData({
      origin: "https://steelbuild-pro.com",
      description: "d",
      contactEmail: "a@b.test",
      faqs: [{ question: "Q </script><b>", answer: "A" }],
      proMonthlyPrice: LIST_PRICES.pro.month,
      accessByRequest: true,
    });
    expect(json).not.toContain("<");
    const types = JSON.parse(json)["@graph"].map(
      (n: { "@type": string }) => n["@type"]
    );
    expect(types).toEqual([
      "Organization",
      "WebSite",
      "WebPage",
      "Product",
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
    expect(html).toContain(
      `content="https://steelbuild-pro.com${SOCIAL_IMAGE_PATH}"`
    );
    expect(html).toContain(`<title>${HOME_TITLE}</title>`);
    for (const attribute of [
      'name="description"',
      'property="og:description"',
      'name="twitter:description"',
    ])
      expect(html).toContain(
        `<meta ${attribute} content="${HOME_DESCRIPTION}">`
      );
    for (const attribute of ['property="og:title"', 'name="twitter:title"'])
      expect(html).toContain(`<meta ${attribute} content="${HOME_TITLE}">`);
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain('property="og:image:type" content="image/png"');
    expect(html).toContain(
      `name="twitter:image:alt" content="${SOCIAL_IMAGE_ALT}"`
    );
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain(
      'name="robots" content="index, follow, max-image-preview:large"'
    );
    const data = JSON.parse(
      /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]
    );
    const faq = data["@graph"].find(
      (n: { "@type": string }) => n["@type"] === "FAQPage"
    );
    expect(faq.mainEntity).toHaveLength(8);
    expect(faq.mainEntity[0].name).toBe("What steel workflows does it cover?");
    // Answers are plain text: no markup carried over from the page.
    expect(JSON.stringify(faq)).not.toMatch(/\\u003c|<a /);
    expect(html).not.toContain('alt=""');
    const product = data["@graph"].find(
      (n: { "@type": string }) => n["@type"] === "Product"
    );
    expect(product["@id"]).toBe("https://steelbuild-pro.com/#product");
    expect(product.brand).toEqual({ "@type": "Brand", name: "SteelBuild Pro" });
    expect(product.offers.price).toBe(LIST_PRICES.pro.month.toFixed(2));
    expect(product.offers.priceCurrency).toBe("USD");
    expect(product.offers.priceSpecification).toEqual({
      "@type": "UnitPriceSpecification",
      price: LIST_PRICES.pro.month.toFixed(2),
      priceCurrency: "USD",
      billingDuration: "P1M",
    });
    expect(product.offers.description).toContain(
      "one office seat, with 10 field sign-ins included"
    );
    expect(product.offers.description).not.toContain("by request");
    expect(product).not.toHaveProperty("review");
    expect(product).not.toHaveProperty("aggregateRating");
    expect(product.offers).not.toHaveProperty("availability");
  });

  it("uses a real 1200 by 630 PNG preview asset without changing the page policy", () => {
    const png = readFileSync(
      join(__dirname, "../../client/public", SOCIAL_IMAGE_PATH)
    );
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    const html = landingPage({
      signupOpen: true,
      needsCode: true,
      trialDays: 14,
      contactEmail: "hello@example.test",
      canonicalOrigin: "https://steelbuild-pro.com",
    });
    expect(html).toContain("Access is available by request.");
  });
});
