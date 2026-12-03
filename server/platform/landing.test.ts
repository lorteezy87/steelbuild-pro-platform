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
      expect(html).toContain(`<b>$${LIST_PRICES[key].month}</b>`);
      expect(html).toContain(`<b>$${LIST_PRICES[key].year}</b>`);
      // yearly is ten months, as the page says
      expect(LIST_PRICES[key].year).toBe(LIST_PRICES[key].month * 10);
    }
    expect(html).toContain(`From ${DEFAULT_PLANS.team.minSeats} seats`);
    expect(html).toContain(`From ${DEFAULT_PLANS.enterprise.minSeats} seats`);
    expect(html).toContain(`${DEFAULT_PLANS.trial.seats} seats`);
  });

  it("shows a continuation sheet that adds up", () => {
    const html = landingPage(base);
    // total scheduled 371,400; completed and stored 194,100; 5% retainage 9,705
    expect(html).toContain("<td>371,400</td>");
    expect(html).toContain("<td>194,100</td>");
    expect(html).toContain("<td>177,300</td>");
    expect(html).toContain("<td>9,705</td>");
  });

  it("shows the product screens from files that exist, one at a time without script", () => {
    const html = landingPage(base);
    const shots = [
      ...html.matchAll(
        /src="\/site\/screens\/([a-z]+\.webp)" width="\d+" height="\d+" alt="[^"]+"/g
      ),
    ];
    expect(shots).toHaveLength(4);
    for (const [, file] of shots)
      expect(
        existsSync(join(__dirname, "../../client/public/site/screens", file))
      ).toBe(true);
    // one radio per screen, the first one chosen
    expect(html.match(/name="shot"/g)).toHaveLength(4);
    expect(html.match(/name="shot" id="shot-[a-z]+" checked/g)).toHaveLength(1);
  });

  it("escapes the contact address", () => {
    const html = landingPage({ ...base, contactEmail: 'a"b<c>@example.test' });
    expect(html).not.toContain('a"b<c>');
  });
});
