import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  SOCIAL_IMAGE_ALT,
  SOCIAL_IMAGE_PATH,
  structuredData,
  type Faq,
} from "./seo";
import { LIST_PRICES } from "./landing";
import { escapeHtml } from "../services/mail";

/**
 * The public front page: the 3D parallax landing page of 2026-12-21.
 *
 * It is a prebuilt script bundle in client/public/site/landing (served from /site/landing by the
 * platform routes). This module only writes the HTML shell around it, with the search and link-preview
 * tags the server-rendered page carried, so the front page keeps its title, canonical address and preview.
 *
 * To swap in a new build: replace client/public/site/landing and update LANDING_SCRIPT and LANDING_STYLE to
 * the new hashed file names. landingApp.test.ts fails if either file is missing, or if LANDING_FAQS or the
 * Pro price no longer match what the new build shows.
 *
 * The feature pages still use the server-rendered look in landing.ts.
 */
const e = escapeHtml;

export const LANDING_SCRIPT = "/site/landing/assets/index-JGtCxhAr.js";
export const LANDING_STYLE = "/site/landing/assets/index-DotPHcbb.css";

/**
 * The questions and answers the bundle shows, word for word. Search engines are told only what a visitor can
 * read on the page, so copy these again when a new build changes them.
 */
export const LANDING_FAQS: Faq[] = [
  {
    question: "What steel workflows does SteelBuild Pro cover?",
    answer:
      "Erection sequences, readiness gates, delivery loads, lift plans, daily field records, labor and job cost, and cumulative pay applications. Drawing releases and delivery dates connect directly to the schedule, while approved field records feed progress and cost reporting.",
  },
  {
    question: "Can I bring in the schedule I already have?",
    answer:
      "Yes, through Microsoft Project XML import. Tasks, outline hierarchy, durations, dependencies, milestones, and percent complete import cleanly with dates recalculated on the job’s calendar. Resources, imported calendars, actual dates, baselines, costs, and notes do not import. CSV is supported for schedule export.",
  },
  {
    question: "What exactly works without a cell signal?",
    answer:
      "The dedicated offline field workspace saves daily-report drafts and photos after setting up its encrypted vault and caching the job online. Cache an existing report too if you plan to edit it. Reconnect, unlock the vault, and sync to submit and approve online. Submission, approval, billing, and the 3D viewer remain online.",
  },
  {
    question:
      "Does marking a piece erected update production or billing automatically?",
    answer:
      "No. Model milestones are field observations. Supported IFC pieces are captured into a draft daily report, reviewed, submitted, and approved before becoming official production. Reopening a report reverses its posting for clean corrections, and pay applications remain a separate reviewed billing workflow.",
  },
  {
    question: "What can we do with an IFC or GLB model?",
    answer:
      "Team and Enterprise include the browser model workspace for IFC or GLB files up to 150 MB. Supported IFC shipping assemblies can be captured into draft production reports, while GLB meshes serve as visual references. Always verify weights before lift planning—the operator runs off the crane’s chart.",
  },
  {
    question: "What does the read-only assistant actually do?",
    answer:
      "It queries job data within your account permissions, reads supported drawing and document text, and drafts letters or reports for your review. It never modifies job records, submits reports, or sends notices on its own.",
  },
  {
    question: "How do access codes, the 14-day trial, and invitations work?",
    answer:
      "Request an access code to create your workspace for a 14-day trial with every module, 5 office seats, and 10 field sign-ins—no credit card required. Choose a paid plan afterward to keep editing; otherwise your workspace switches to read-only so you can still read and export every record.",
  },
  {
    question: "Do we need to migrate every job at once?",
    answer:
      "No. Start with one active erection job and a clear ownership rule for schedules, field records, and approvals. Office seats are per person, not per project—add more jobs as the team gets comfortable.",
  },
];

/** Scripts, styles, fonts and images from this origin only; no frames, no outside requests. */
export const landingAppPolicy =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function landingAppPage(options: {
  origin?: string;
  canonicalOrigin?: string | null;
  contactEmail: string;
}) {
  const site = options.canonicalOrigin ?? options.origin ?? "";
  const canonical = site
    ? `<link rel="canonical" href="${e(site)}/">
<meta property="og:url" content="${e(site)}/">
<script type="application/ld+json">${structuredData({
        origin: site,
        description: HOME_DESCRIPTION,
        contactEmail: options.contactEmail,
        faqs: LANDING_FAQS,
        proMonthlyPrice: LIST_PRICES.pro.month,
        accessByRequest: true,
      })}</script>`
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
