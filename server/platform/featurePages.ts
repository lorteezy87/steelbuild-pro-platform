import { escapeHtml } from "../services/mail";
import { FEATURE_LINKS } from "./featureLinks";
import { accessWording, LANDING_CSS, type LandingOptions } from "./landing";

/**
 * One public page per thing an erector searches for. Same look and the same no-script rule as the front page.
 * The wording was approved by the owner on 2026-12-03; every claim describes the product as it runs, and each
 * page says what the feature does not do. Change the product, change the page.
 */
type Item = string | [lead: string, text: string];
type Section = {
  h: string;
  p?: string[];
  list?: Item[];
  ordered?: boolean;
  after?: string;
};
export type FeaturePage = {
  path: string;
  /** <title> */
  title: string;
  description: string;
  eye: string;
  h1: string;
  lede: string[];
  sections: Section[];
  faqs: { q: string; a: string }[];
  shot?: { file: string; w: number; h: number; alt: string; caption: string };
};

export const FEATURE_PAGES: FeaturePage[] = [
  {
    path: "/steel-erection-daily-reports",
    title: "Daily reports for steel erection crews | SteelBuild Pro",
    description:
      "The foreman files the daily report from a phone on the deck, with crew, hours, equipment, work done and photos. It saves without a signal and reaches the office the same day.",
    eye: "Daily reports",
    h1: "Daily reports the foreman files from the deck",
    lede: [
      "A daily report that arrives Monday as a photo of a paper form is a record of what happened. One that arrives the same afternoon is something the project manager can act on. SteelBuild Pro puts the report on the foreman's phone and on the job record at the same time.",
    ],
    shot: {
      file: "report",
      w: 1218,
      h: 970,
      alt: "A printed daily field report with crew hours, equipment and work performed.",
      caption:
        "The printed daily field report: crew and hours, equipment and work performed. Names shown are examples.",
    },
    sections: [
      {
        h: "What goes on the report",
        list: [
          [
            "Crew and hours.",
            "Pick the people who were on the job and enter regular and overtime hours.",
          ],
          ["Equipment.", "What was on site and what it was used for."],
          [
            "Work performed.",
            "What went up today, by sequence, so the report lines up with the schedule.",
          ],
          [
            "Weather.",
            "Filled in from the job's site address with one button, or typed.",
          ],
          ["Photos.", "Taken on the phone and attached to the report."],
        ],
      },
      {
        h: "Built for a phone and gloves",
        p: [
          "Buttons and fields are sized for a thumb. On a phone, crew and equipment show as cards, so nothing scrolls sideways.",
        ],
      },
      {
        h: "No signal on the deck",
        p: [
          "Save the report and its photos on the phone with no connection. It sends when the signal comes back. This covers daily reports and their photos; the rest of the app needs a connection.",
        ],
      },
      {
        h: "What the office gets",
        list: [
          "The report sits on the job the day it is filed, next to the schedule and the loads it refers to.",
          "The project manager reviews it and can send it back with a note.",
          "Approved hours count toward job cost. Nobody retypes them.",
          "A printed daily field report for the general contractor.",
        ],
      },
    ],
    faqs: [
      {
        q: "Do foremen need a paid seat?",
        a: "No. Foremen and crew sign in free, up to 10 for each office seat.",
      },
      {
        q: "Can the foreman fix a report after sending it?",
        a: "The project manager returns it with a note, and the foreman corrects it and sends it again.",
      },
      {
        q: "Does it replace the general contractor's daily log?",
        a: "No. It is your record. Print it or send the PDF if the general contractor wants a copy.",
      },
    ],
  },
  {
    path: "/crane-lift-plans",
    title: "Crane lift plans for steel erection | SteelBuild Pro",
    description:
      "Draft, review and issue crane lift plans on the job they belong to, with checks against the load chart and the lift path. A planning aid for erectors.",
    eye: "Lift plans",
    h1: "Lift plans that live on the job",
    lede: [
      "A lift plan built in a separate spreadsheet has no idea which pieces it is lifting or when they arrive. In SteelBuild Pro the plan sits on the job, next to the sequence it serves, the loads that feed it and the equipment booked for it.",
    ],
    sections: [
      {
        h: "Draft, review, issue",
        list: [
          [
            "Draft",
            "the plan: crane, configuration, radius, load and rigging.",
          ],
          [
            "Review",
            "it with the people who sign off on lifts at your company.",
          ],
          [
            "Issue",
            "it, so the crew works from the current plan and not the last draft.",
          ],
        ],
      },
      {
        h: "Checks while you plan",
        list: [
          "The lift is checked against the load chart you enter for the crane.",
          "The lift path is checked against the obstacles you mark on the plan.",
          "A weight calculator adds up the piece, rigging and block.",
          "On plans with the 3D model workspace, add pieces from the job's model to the plan.",
        ],
      },
      {
        h: "What it is not",
        p: [
          "It is a planning aid. The numbers it checks are the ones you give it. The operator still works from the crane's own chart, and the lift director still owns the lift. It does not replace an engineered lift plan where one is required.",
        ],
      },
    ],
    faqs: [
      {
        q: "Which plans include lift plans?",
        a: "Every plan. Adding pieces from a 3D model needs Team or Enterprise.",
      },
      {
        q: "Where do the crane's capacities come from?",
        a: "You enter the chart for the crane and configuration you are using.",
      },
      {
        q: "Can I print it?",
        a: "Yes. The issued plan prints for the toolbox talk and the job file.",
      },
    ],
  },
  {
    path: "/steel-erection-look-ahead-schedule",
    title: "Three-week look-ahead schedule for steel erectors | SteelBuild Pro",
    description:
      "A three-week look-ahead that checks itself. Every activity is checked against open RFIs, unreleased drawings and late loads, with a link to what is in the way.",
    eye: "Look-ahead",
    h1: "The three-week look-ahead that checks itself",
    lede: [
      "Most look-aheads are a filtered view of the schedule. They show what is planned, not whether it can happen. A crew and a crane show up for sequence 3, and that is when someone remembers RFI 014 was never answered.",
      "SteelBuild Pro checks every activity in the next three weeks against the rest of the job. If something is in the way, the look-ahead says what it is and links to it.",
    ],
    shot: {
      file: "schedule",
      w: 1800,
      h: 793,
      alt: "The erection schedule: tasks by building with durations, dates, percent complete and dependency lines on a Gantt chart.",
      caption:
        "The erection schedule the look-ahead reads from, with dependency lines between tasks.",
    },
    sections: [
      {
        h: "What it checks",
        list: [
          ["Open RFIs.", "An unanswered RFI holds the work it is tied to."],
          [
            "Drawings that are not released.",
            "Sheets still in detailing, in review or sent back for revision.",
          ],
          [
            "Late and at-risk loads.",
            "A load past its need-on-site date, promised after it, or received short or damaged.",
          ],
        ],
      },
      {
        h: "What you see",
        p: [
          'Each sequence in the three weeks reads one of two ways: clear to start, or held, with the reason and a link. "Open RFI: RFI 014, moment connection at C/3." "At-risk load: load 7 promised Dec 17, needed Dec 14."',
        ],
      },
      {
        h: "Where the dates come from",
        list: [
          [
            "The schedule.",
            "Build it here, or bring it in from Microsoft Project (XML) or a spreadsheet (CSV). Tasks, outline, durations, links, milestones and percent complete come across.",
          ],
          [
            "The drawing log.",
            "Every sheet has a status from detailing through released.",
          ],
          [
            "Deliveries.",
            "Every load sits against the date its sequence needs it on site, with what the fabricator promised and what arrived.",
          ],
        ],
        after:
          "Nobody retypes a need date from the schedule into a delivery log. Change the schedule and the loads it needs move with it.",
      },
    ],
    faqs: [
      {
        q: "Is it for fabricators?",
        a: "No. It is built around the erection job. It tracks the fabricator's release and delivery dates because they drive the field.",
      },
      {
        q: "Do I have to rebuild my schedule?",
        a: "No. Import the one you have.",
      },
      {
        q: "Does it level crews or cranes for me?",
        a: "No. It tells you what is blocked and why. The call on what to do about it is yours.",
      },
    ],
  },
  {
    path: "/steel-subcontractor-pay-applications",
    title:
      "Schedule of values and pay applications for steel subcontractors | SteelBuild Pro",
    description:
      "Build the monthly pay application from the schedule of values. Previous billing, this period, stored material and retainage are worked out, in the G702 and G703 layout.",
    eye: "Pay applications",
    h1: "The pay app adds up before you send it",
    lede: [
      "This month's application is usually last month's spreadsheet with new numbers typed over the old ones. One broken formula and the retainage is wrong, and you find out when the general contractor kicks it back.",
      "In SteelBuild Pro, enter what was done this period and what is stored. Previous applications carry forward, and the continuation sheet, retainage and cover-sheet totals follow.",
    ],
    sections: [
      {
        h: "Schedule of values",
        list: [
          "Base contract lines and change orders in one schedule.",
          "Change orders sit in their own section, so the original contract sum stays readable.",
        ],
      },
      {
        h: "Pay applications",
        list: [
          "Built in the G702 and G703 layout: cover sheet and continuation sheet.",
          "Applications are cumulative. Application 4 starts where application 3 ended.",
          "Retainage is set separately for completed work and stored material.",
          "Previous billing, this period, stored material, total to date, percent complete and balance to finish are worked out for each line.",
        ],
      },
      {
        h: "Next to the job cost",
        p: [
          "Expenses and job financials sit in the same place as the billing, so what you have billed and what the job has cost are on one screen.",
        ],
      },
      {
        h: "What it is not",
        p: [
          "It is not accounting software and does not post to your general ledger. It lays the application out in the G702 and G703 format; it does not supply AIA's licensed forms. If your contract requires the original AIA documents, you still get those from AIA.",
        ],
      },
    ],
    faqs: [
      {
        q: "Which plans include it?",
        a: "Pro, Team and Enterprise all include financials, the schedule of values and pay applications.",
      },
      {
        q: "Who can see the dollars?",
        a: "Only people you give financial access to. Foremen and crew on field sign-ins do not see job cost.",
      },
      {
        q: "Can I print it for the general contractor?",
        a: "Yes. The application prints as a cover sheet and continuation sheet.",
      },
    ],
  },
  {
    path: "/ironworker-crew-timesheets",
    title:
      "Crew timesheets and payroll export for steel erectors | SteelBuild Pro",
    description:
      "Enter the crew's week by job, regular and overtime. Check it on one roster, then export an Excel workbook for payroll with hours by person, by job and by day.",
    eye: "Crew hours",
    h1: "The crew's week, checked before payroll",
    lede: [
      "The hours come in on paper, in texts and from memory. Someone types them into a spreadsheet, someone else checks it, and payroll gets whatever survived. SteelBuild Pro keeps the week in one place, by job, and gives payroll a workbook that adds up.",
    ],
    sections: [
      {
        h: "Enter the week by job",
        list: [
          "Add a job to the week, add the people who were on it, and type regular and overtime hours for each day.",
          [
            "Copy last week's crew",
            "brings the same people onto the same jobs, with or without last week's hours.",
          ],
          "It saves as you type. A line on the screen always says whether everything is saved.",
          "On a phone, the timesheet shows one day at a time.",
        ],
      },
      {
        h: "One roster for the whole week",
        p: [
          "Everyone in the company, with the hours each had on each day across all jobs: regular, overtime and week total. Hours from daily reports and from a person's own timesheet show up here too, so a double entry is easy to spot.",
        ],
      },
      {
        h: "Payroll workbook in Excel",
        p: ["One file, three sheets that always agree:"],
        ordered: true,
        list: [
          [
            "Payroll summary.",
            "One row per person: hours by day, each pay type in its own column, and the week total.",
          ],
          ["By job.", "One row per person and job, for job costing."],
          [
            "Detail.",
            "One row per entry, to trace any number back to the day and job.",
          ],
        ],
        after:
          "Totals are live formulas, so a number corrected in Excel still adds up.",
      },
      {
        h: "Three weeks of manpower",
        p: [
          "A three-week manpower look-ahead shows how many people each job needs by role, next to who is assigned.",
        ],
      },
      {
        h: "What it is not",
        p: [
          "It does not run payroll, calculate taxes or handle union fringe reporting. It gets clean, checked hours to whoever does.",
        ],
      },
    ],
    faqs: [
      {
        q: "Do hours count toward job cost?",
        a: "Yes. Saved crew hours are approved time entries and count the same way approved daily-report hours do.",
      },
      {
        q: "Does it work with my payroll system?",
        a: "It exports Excel and CSV. A direct connection to a payroll system is not built.",
      },
      {
        q: "Can the crew enter their own hours?",
        a: "Yes. Crew on free field sign-ins can turn in their own timesheet for approval.",
      },
    ],
  },
];

export const featurePage = (path: string) =>
  FEATURE_PAGES.find(p => p.path === path) ?? null;

const e = escapeHtml;
const item = (i: Item) =>
  typeof i === "string"
    ? `<li>${e(i)}</li>`
    : `<li><strong>${e(i[0])}</strong> ${e(i[1])}</li>`;

/** Reading layout for a feature page, on top of the front page's own styles. */
const CSS = `
.doc .wrap{max-width:52rem;padding-block:4.5rem 5rem}
.doc h1.h{font-size:clamp(2.6rem,5.4vw,4.25rem);line-height:.96}
.doc .lede{max-width:none;margin-top:1.5rem;font-size:1.125rem}
.doc h2{font:600 1.75rem/1.05 var(--cond);letter-spacing:.02em;text-transform:uppercase;color:var(--gold);margin:3rem 0 1rem;padding-bottom:.75rem;border-bottom:1px solid var(--edge)}
.doc p{color:var(--soft);margin-top:.875rem}
.doc ul,.doc ol{margin:.875rem 0 0;padding-left:1.25rem;display:grid;gap:.625rem;color:var(--soft)}
.doc li strong{color:var(--text);font-weight:600}
.doc .sheet{margin-top:2.5rem}
.doc .sheet img{display:block;width:100%;height:auto;background:#fff}
.doc .qa{margin-top:1rem}
.doc .crumb{font-size:.9375rem;color:var(--dim);margin:0 0 1.5rem}
.doc .crumb a{color:var(--soft)}
.doc .more{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;margin-top:1rem}
`;

export function renderFeaturePage(page: FeaturePage, options: LandingOptions) {
  const { primary, fine, mail } = accessWording(options);
  const site = options.canonicalOrigin ?? options.origin ?? "";
  const url = `${site}${page.path}`;
  const data = site
    ? `<link rel="canonical" href="${e(url)}">
<meta property="og:url" content="${e(url)}">
<script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebPage",
            "@id": `${url}#page`,
            url,
            name: page.title,
            description: page.description,
            isPartOf: { "@id": `${site}/#website` },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                name: "SteelBuild Pro",
                item: `${site}/`,
              },
              { "@type": "ListItem", position: 2, name: page.eye, item: url },
            ],
          },
          {
            "@type": "FAQPage",
            mainEntity: page.faqs.map(f => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          },
        ],
      }).replace(/</g, "\\u003c")}</script>`
    : "";
  const sections = page.sections
    .map(s => {
      const tag = s.ordered ? "ol" : "ul";
      return `<h2>${e(s.h)}</h2>${(s.p ?? []).map(p => `<p>${e(p)}</p>`).join("")}${
        s.list ? `<${tag}>${s.list.map(item).join("")}</${tag}>` : ""
      }${s.after ? `<p>${e(s.after)}</p>` : ""}`;
    })
    .join("\n");
  const shot = page.shot
    ? `<figure class="sheet"><img src="/site/screens/${page.shot.file}.webp" width="${page.shot.w}" height="${page.shot.h}" alt="${e(page.shot.alt)}" loading="lazy"><figcaption>${e(page.shot.caption)}</figcaption></figure>`
    : "";
  const others = FEATURE_LINKS.filter(l => l.href !== page.path)
    .map(l => `<a href="${l.href}">${l.label}</a>`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(page.title)}</title>
<meta name="description" content="${e(page.description)}">
<meta property="og:title" content="${e(page.h1)}">
<meta property="og:description" content="${e(page.description)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="SteelBuild Pro">
<meta property="og:image" content="${e(site)}/site/og.jpg">
<meta name="twitter:card" content="summary_large_image">
${data}
<meta name="theme-color" content="#0B0E11">
<link rel="icon" href="/site/icon.png">
<link rel="preload" href="/site/fonts/barlow-condensed-latin-700.woff2" as="font" type="font/woff2" crossorigin>
<style>${LANDING_CSS}${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<div class="wrap">
<a class="logo" href="/" aria-label="SteelBuild Pro home"><img src="/site/badge.webp" width="480" height="317" alt="SteelBuild Pro"></a>
<nav aria-label="Site"><a class="link" href="/#covers">What it covers</a><a class="link" href="/#pricing">Pricing</a><a class="link" href="/#questions">Questions</a><a class="btn line small" href="/signin">Sign in</a></nav>
</div>
</header>
<main id="main">
<article class="doc band">
<div class="wrap">
<p class="crumb"><a href="/">SteelBuild Pro</a> / ${e(page.eye)}</p>
<h1 class="h">${e(page.h1)}</h1>
${page.lede.map(p => `<p class="lede">${e(p)}</p>`).join("")}
${shot}
${sections}
<h2>Common questions</h2>
<div class="qa">${page.faqs.map(f => `<div><h3>${e(f.q)}</h3><p>${e(f.a)}</p></div>`).join("")}</div>
<h2>More of the job on the same record</h2>
<nav class="more" aria-label="Other parts of the product">${others}</nav>
</div>
</article>
<section class="close plate" aria-labelledby="close-h">
<div class="wrap">
<h2 class="h" id="close-h">Put your next job on it.</h2>
<p class="lede">SteelBuild Pro is project management for steel erectors: schedule, drawings, loads, lift plans, daily reports and pay applications on one job record.</p>
<div class="cta">${primary}<a class="btn line" href="/#pricing">See pricing</a></div>
<p class="fine">${fine}</p>
</div>
</section>
</main>
<footer><div class="wrap"><span>© ${new Date().getFullYear()} SteelBuild Pro</span><nav aria-label="Legal"><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/dpa">Data processing</a><a href="${mail}">${e(options.contactEmail)}</a></nav></div></footer>
</body>
</html>`;
}
