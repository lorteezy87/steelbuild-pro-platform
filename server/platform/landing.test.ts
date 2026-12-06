import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLANS } from "../../shared/plans";
import { landingPage, landingPolicy, LIST_PRICES } from "./landing";

const base = {
  signupOpen: true,
  needsCode: false,
  trialDays: 14,
  contactEmail: "hello@example.test",
};

describe("the public front page", () => {
  it("has no script and loads nothing from another origin", () => {
    const html = landingPage(base);
    // No script runs. The one allowed <script> is a JSON-LD data block, present only with a site address.
    expect(html).not.toMatch(/<script|javascript:|\son[a-z]+=/i);
    const listed = landingPage({ ...base, origin: "https://example.test" });
    expect(listed.match(/<script/gi)).toHaveLength(1);
    expect(listed).toContain('<script type="application/ld+json">');
    expect(listed).not.toMatch(/javascript:|\son[a-z]+=/i);
    // every address in the markup is this origin, a fragment or the contact address
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g))
      expect(url).toMatch(/^(\/|#|mailto:)/);
    for (const [, url] of html.matchAll(/url\(([^)]+)\)/g))
      expect(url).toMatch(/^\/site\//);
    expect(landingPolicy).toContain("default-src 'none'");
    expect(landingPolicy).not.toContain("script-src");
  });

  it("offers the trial only when a visitor can start one themselves", () => {
    const open = landingPage(base);
    expect(open).toContain('href="/signup">Start a 14-day trial');
    const coded = landingPage({ ...base, needsCode: true });
    expect(coded).not.toContain("Start a 14-day trial");
    expect(coded).toContain("Ask for access");
    expect(coded).toContain('href="/signup">Create your workspace');
    const closed = landingPage({ ...base, signupOpen: false });
    expect(closed).not.toContain("/signup");
    expect(closed).toContain("mailto:hello@example.test");
  });

  it("states the plans as the catalog defines them", () => {
    const html = landingPage(base);
    for (const key of ["pro", "team", "enterprise"] as const) {
      // The monthly price, and the yearly-equivalent monthly price, both ride the billing toggle.
      const month = LIST_PRICES[key].month;
      expect(html).toContain(`<span class="mo">${month}</span>`);
      expect(html).toContain(
        `<span class="yr">${((month * 10) / 12).toFixed(2)}</span>`
      );
      // the annual total appears in the yearly detail
      expect(html).toContain(
        `$${LIST_PRICES[key].year.toLocaleString("en-US")}`
      );
      // yearly is ten months, as the page says
      expect(LIST_PRICES[key].year).toBe(LIST_PRICES[key].month * 10);
    }
    expect(html).toContain(`From ${DEFAULT_PLANS.team.minSeats} office seats`);
    expect(html).toContain(
      `From ${DEFAULT_PLANS.enterprise.minSeats} office seats`
    );
    expect(html).toContain(`${DEFAULT_PLANS.trial.seats} office seats`);
  });

  it("shows the example pay application with totals that add up", () => {
    const html = landingPage(base);
    // The illustrative summary: completed and stored 194,100, with 5% retainage 9,705.
    expect(html).toContain("$194,100");
    expect(html).toContain("$9,705.00");
    // a couple of the line items that sum into it
    expect(html).toContain("<td>$142,000</td>");
    expect(html).toContain("<td>$18,500</td>");
    // clearly labelled as an illustration, not an app screenshot
    expect(html).toContain("not an app screenshot");
  });

  it("shows the four product screens from files that exist, one at a time without script", () => {
    const html = landingPage(base);
    // Each screen's panel loads its own image from /site/screens.
    const files = [
      ...new Set(
        [...html.matchAll(/src="\/site\/screens\/([a-z]+\.webp)"/g)].map(
          m => m[1]
        )
      ),
    ];
    expect(files.sort()).toEqual([
      "model.webp",
      "overview.webp",
      "report.webp",
      "schedule.webp",
    ]);
    for (const file of files)
      expect(
        existsSync(join(__dirname, "../../client/public/site/screens", file))
      ).toBe(true);
    // one radio per screen, the first one chosen, and no script drives them
    expect(html.match(/name="screen"/g)).toHaveLength(4);
    expect(
      html.match(/name="screen" id="screen-[a-z]+" checked/g)
    ).toHaveLength(1);
  });

  it("escapes the contact address", () => {
    const html = landingPage({ ...base, contactEmail: 'a"b<c>@example.test' });
    expect(html).not.toContain('a"b<c>');
  });
});
