import type { Request, Response, Router } from "express";
import { FEATURE_LINKS } from "./featureLinks";
import { platformHosts } from "./frontDoor";

/**
 * What search engines need from the public site: one address that counts as the real one, a robots file,
 * a sitemap, and a description of the product they can read as data.
 *
 * The service answers on several hostnames (the bare domain, www, and the sign-in host). Without a stated
 * canonical address a search engine sees the same page three times and splits its standing between them.
 */

/** The address search engines are told is the real one: SITE_CANONICAL_HOST if it is one of ours, else the shortest of our hostnames. */
export function canonicalHost(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const hosts = platformHosts(env);
  if (!hosts.length) return null;
  const chosen = env.SITE_CANONICAL_HOST?.trim().toLowerCase();
  if (chosen && hosts.includes(chosen)) return chosen;
  // The bare domain has the fewest labels; a tie keeps the configured order.
  return [...hosts].sort(
    (a, b) => a.split(".").length - b.split(".").length
  )[0];
}
export const canonicalOrigin = (env: NodeJS.ProcessEnv = process.env) => {
  const host = canonicalHost(env);
  return host ? `https://${host}` : null;
};

/** Public pages worth indexing. Sign-in, signup and legal pages are left out on purpose. */
export const publicPaths = (): string[] => [
  "/",
  ...FEATURE_LINKS.map(l => l.href),
];

export function robotsTxt(origin: string | null) {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /signin",
    "Disallow: /signup",
    ...(origin ? ["", `Sitemap: ${origin}/sitemap.xml`] : []),
    "",
  ].join("\n");
}

/** A company's workspace is private: nothing on it should be crawled or listed. */
export const PRIVATE_ROBOTS = "User-agent: *\nDisallow: /\n";

export function sitemapXml(
  origin: string,
  paths: readonly string[] = publicPaths()
) {
  const urls = paths
    .map(p => `<url><loc>${origin}${p === "/" ? "/" : p}</loc></url>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`;
}

export type Faq = { question: string; answer: string };

/**
 * schema.org data for the front page, as a JSON-LD data block. It is data, not script: nothing runs, and the
 * page's policy still allows no script. `<` is escaped so no text in it can close the block.
 */
export function structuredData(input: {
  origin: string;
  description: string;
  contactEmail: string;
  faqs: Faq[];
}) {
  const { origin } = input;
  const graph = [
    {
      "@type": "Organization",
      "@id": `${origin}/#organization`,
      name: "SteelBuild Pro",
      url: `${origin}/`,
      logo: `${origin}/site/icon.png`,
      email: input.contactEmail,
    },
    {
      "@type": "WebSite",
      "@id": `${origin}/#website`,
      url: `${origin}/`,
      name: "SteelBuild Pro",
      publisher: { "@id": `${origin}/#organization` },
    },
    {
      "@type": "SoftwareApplication",
      name: "SteelBuild Pro",
      url: `${origin}/`,
      applicationCategory: "BusinessApplication",
      applicationSubCategory: "Construction project management",
      operatingSystem: "Web",
      description: input.description,
      image: `${origin}/site/og.jpg`,
      audience: {
        "@type": "BusinessAudience",
        audienceType: "Structural steel erectors",
      },
      publisher: { "@id": `${origin}/#organization` },
    },
    ...(input.faqs.length
      ? [
          {
            "@type": "FAQPage",
            mainEntity: input.faqs.map(f => ({
              "@type": "Question",
              name: f.question,
              acceptedAnswer: { "@type": "Answer", text: f.answer },
            })),
          },
        ]
      : []),
  ];
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": graph,
  }).replace(/</g, "\\u003c");
}

/**
 * Where a request for the www address should be sent instead, or null to serve it as it is. Only the "www."
 * form of the canonical host is moved, only for pages (never the API, so webhooks and sign-in callbacks are
 * untouched), and only to this service's own canonical address.
 */
export function wwwRedirect(
  host: string,
  method: string,
  url: string,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const canonical = canonicalHost(env);
  if (!canonical || host.toLowerCase() !== `www.${canonical}`) return null;
  if (method !== "GET" && method !== "HEAD") return null;
  if (!url.startsWith("/") || url.startsWith("//") || url.startsWith("/api/"))
    return null;
  return `https://${canonical}${url}`;
}

export function registerSeo(router: Router) {
  // A canonical tag is a hint and search engines may ignore it; a permanent redirect is not.
  router.use((req, res, next) => {
    const target = wwwRedirect(
      (req.headers.host ?? "").replace(/:\d+$/, ""),
      req.method,
      req.originalUrl
    );
    if (!target) return next();
    res.set("Cache-Control", "public, max-age=3600").redirect(301, target);
  });
  router.get("/robots.txt", (_req: Request, res: Response) => {
    res
      .set("Cache-Control", "public, max-age=3600")
      .type("text/plain")
      .send(robotsTxt(canonicalOrigin()));
  });
  router.get("/sitemap.xml", (_req: Request, res: Response) => {
    const origin = canonicalOrigin();
    if (!origin)
      return void res.status(404).type("text/plain").send("Not found");
    res
      .set("Cache-Control", "public, max-age=3600")
      .type("application/xml")
      .send(sitemapXml(origin));
  });
}
