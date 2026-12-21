import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  SOCIAL_IMAGE_ALT,
  SOCIAL_IMAGE_PATH,
} from "./seo";
import { escapeHtml } from "../services/mail";

/**
 * The public front page: the 3D parallax landing page of 2026-12-21.
 *
 * It is a prebuilt script bundle in client/public/site/landing (served from /site/landing by the
 * platform routes). This module only writes the HTML shell around it, with the search and link-preview
 * tags the server-rendered page carried, so the front page keeps its title, canonical address and preview.
 *
 * To swap in a new build: replace client/public/site/landing and update LANDING_SCRIPT and LANDING_STYLE to
 * the new hashed file names. landingApp.test.ts fails if either file is missing.
 *
 * The feature pages still use the server-rendered look in landing.ts.
 */
const e = escapeHtml;

export const LANDING_SCRIPT = "/site/landing/assets/index-JGtCxhAr.js";
export const LANDING_STYLE = "/site/landing/assets/index-DotPHcbb.css";

/** Scripts, styles, fonts and images from this origin only; no frames, no outside requests. */
export const landingAppPolicy =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function landingAppPage(options: {
  origin?: string;
  canonicalOrigin?: string | null;
}) {
  const site = options.canonicalOrigin ?? options.origin ?? "";
  const canonical = site
    ? `<link rel="canonical" href="${e(site)}/">
<meta property="og:url" content="${e(site)}/">`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${HOME_TITLE}</title>
<meta name="description" content="${HOME_DESCRIPTION}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SteelBuild Pro">
<meta property="og:locale" content="en_US">
<meta property="og:title" content="${HOME_TITLE}">
<meta property="og:description" content="${HOME_DESCRIPTION}">
<meta property="og:image" content="${e(site)}${SOCIAL_IMAGE_PATH}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${SOCIAL_IMAGE_ALT}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${HOME_TITLE}">
<meta name="twitter:description" content="${HOME_DESCRIPTION}">
<meta name="twitter:image" content="${e(site)}${SOCIAL_IMAGE_PATH}">
<meta name="twitter:image:alt" content="${SOCIAL_IMAGE_ALT}">
${canonical}
<link rel="icon" type="image/png" href="/site/landing/icon.png">
<script type="module" crossorigin src="${LANDING_SCRIPT}"></script>
<link rel="stylesheet" crossorigin href="${LANDING_STYLE}">
</head>
<body>
<div id="root"></div>
<noscript><p style="font-family:sans-serif;padding:2rem">SteelBuild Pro: project management for structural steel erectors. <a href="/signin">Sign in</a></p></noscript>
</body>
</html>`;
}
