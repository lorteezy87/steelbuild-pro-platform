import type { IconName } from "../dashboard/icons";
import type { CardName } from "./CardTile";
import type { Box } from "./DashboardCrop";

// Every piece of copy on the SteelBuild Pro landing page. What it says about the product follows the server-rendered
// front page (server/platform/landing.ts) and the plan catalog (shared/plans.ts): keep the two in step. Prices are
// LIST_PRICES in landing.ts; Stripe is what actually charges. The job in the dashboard is an invented example
// (src/dashboard/content.ts). There are no customer names, quotes or usage figures on this page: add them only when
// they are real and you have permission to use them.

/* the parts of the 1920 × 1080 dashboard the crops show (dashboard px), and the stretch of its timeline each card or
   crop plays as it scrolls into view (seconds of the 19-second loop) */
const CROP = {
  device: [40, 40, 1840, 1000],
  sidebar: [64, 128, 340, 888],
  topBar: [52, 44, 980, 88],
} as const satisfies Record<string, Box>;

const PLAY = {
  all: [0, 16],
  winRate: [0, 2.6],
  kpis: [2.8, 4.8],
  chart: [13.2, 15.4],
  insights: [7.7, 11.2],
  deals: [16, 16],
  sidebar: [5.4, 7.6],
  topBar: [10.6, 12.4],
} as const satisfies Record<string, readonly [number, number]>;

/** a card name, typed */
const card = (name: CardName) => name;

/** the platform's own pages; this page links to them as they are */
const SIGNUP = "/signup";
const SIGNIN = "/signin";
/** TRIAL_DAYS on the platform (14 unless the server sets another) and the trial plan's seats */
const TRIAL_DAYS = 14;
const TRIAL_SEATS = 5;
/** FIELD_SEATS_PER_SEAT in shared/plans.ts */
const FIELD_SEATS = 10;

export const BRAND = "SteelBuild Pro";

export const NAV = {
  links: [
    { label: "Product", href: "#product" },
    { label: "Look-ahead", href: "#ai" },
    { label: "In the field", href: "#field" },
    { label: "Pricing", href: "#pricing" },
  ],
  signIn: { label: "Sign in", href: SIGNIN },
  cta: { label: "Start a trial", href: SIGNUP },
};

/** The one slogan. site/index.html repeats it in the page title: change both together. */
export const SLOGAN = "Built by those who have built, for those who build.";

export const HERO = {
  title: ["Know what is holding up", "the iron"],
  lead: "SteelBuild Pro is project management for steel erectors. The schedule, drawings, loads, lift plans, daily reports and pay applications sit on one job record, so an open RFI or a late load shows up on the look-ahead before it costs you a crane day.",
  primary: { label: `Start a ${TRIAL_DAYS}-day trial`, href: SIGNUP },
  secondary: { label: "See how it works", href: "#product" },
  note: `${TRIAL_DAYS} days · Every module · ${TRIAL_SEATS} seats · No card`,
  dashboard: {
    label:
      "An example job in SteelBuild Pro: look-ahead readiness, steel received, pay applications, the assistant, erection sequences and crew hours",
    box: CROP.device,
    play: PLAY.all,
    speed: 1.6, // the whole dashboard comes alive in 10 s, then holds
  },
};

/** the strip under the hero: what sits on the one job record */
export const LOGOS = {
  title: "One job record for",
  items: [
    { icon: "schedule", label: "Schedule" },
    { icon: "drawings", label: "Drawings" },
    { icon: "rfi", label: "RFIs" },
    { icon: "deliveries", label: "Deliveries" },
    { icon: "lifts", label: "Lift plans" },
    { icon: "dailies", label: "Daily reports" },
    { icon: "reports", label: "Pay applications" },
  ] as const satisfies readonly { icon: IconName; label: string }[],
};

/** the four product cards share one size (dashboard px), so the grid's rows line up */
export const FEATURE_CARD_SIZE = [576, 424] as const;

export const FEATURES = {
  id: "product",
  eyebrow: "What it covers",
  title: "One record from the first drawing to the last pay application",
  lead: "Each part of the job feeds the next one. Nobody retypes a need date from the schedule into a delivery log.",
  tiles: [
    {
      key: "winRate",
      title: "The look-ahead checks itself",
      text: "Every activity in the next three weeks is checked against open RFIs, unreleased drawings and late loads, with a link to what is in the way.",
      card: card("winRate"),
      play: PLAY.winRate,
    },
    {
      key: "kpis",
      title: "Every load against its need date",
      text: "What the fabricator promised and what arrived, against the date its sequence needs it on site. A promise after that date shows as at risk.",
      card: card("kpis"),
      play: PLAY.kpis,
    },
    {
      key: "revenue",
      title: "The pay app adds up before you send it",
      text: "Built in the G702 and G703 layout. Applications are cumulative, so application 4 starts where application 3 ended.",
      card: card("revenue"),
      play: PLAY.chart,
    },
    {
      key: "channels",
      title: "Hours next to the work",
      text: "Timesheets and equipment kept next to the work they were spent on. Foremen and crew turn in their own hours.",
      card: card("channels"),
      play: PLAY.chart,
    },
  ],
};

export const AI = {
  id: "ai",
  eyebrow: "Look-ahead and assistant",
  title: "Ask the job a question",
  lead: "The assistant answers from your live job data, reads the text of drawings and documents, and drafts letters and reports for you to edit. It can look things up and write drafts. It cannot change job records.",
  points: [
    { value: "3 wks", label: "of look-ahead checked against RFIs, drawings and loads" },
    { value: "G702", label: "and G703 pay applications, with retainage worked out" },
    { value: "IFC", label: "and GLB models opened in the browser" },
  ],
  cta: { label: "Try it on one job", href: SIGNUP },
  card: { name: card("insights"), play: PLAY.insights, label: "The assistant flagging a held sequence and a late load" },
};

export const FLOW = {
  eyebrow: "For the trailer and the deck",
  title: "The office and the field on the same job",
  rows: [
    {
      title: "Every part of the job, one click apart",
      text: "Schedule, drawings, deliveries, lift plans and daily reports sit side by side, and what has been billed against the contract stays in sight.",
      box: CROP.sidebar,
      card: null,
      play: PLAY.sidebar,
      label: "The job sidebar with the amount billed against the contract",
      tall: true,
    },
    {
      title: "Daily reports from the deck",
      text: "The foreman files the daily report from a phone or tablet, with photos. Reports save on the device without a signal and send when it comes back.",
      box: CROP.topBar,
      card: null,
      play: PLAY.topBar,
      label: "The top bar with field view switched on",
      tall: false,
    },
    {
      title: "Sequences that flag themselves",
      text: "The job broken into erection sequences, with the tasks, drawings and loads that belong to each. A held sequence is a glance, not a phone call.",
      box: null,
      card: card("deals"),
      play: PLAY.deals,
      label: "Erection sequences with two held",
      tall: false,
    },
  ],
};

/** facts from the plan catalog and current practice, not usage figures */
export const STATS = [
  { value: `${TRIAL_DAYS}`, label: "day trial with every module, no card" },
  { value: `${FIELD_SEATS}`, label: "field sign-ins free with each office seat" },
  { value: "1", label: "workspace and database for each company" },
  { value: "Daily", label: "encrypted off-site backup of each company's data" },
];

/** three cards in the field section (in the template these were customer quotes) */
export const QUOTES = {
  id: "field",
  eyebrow: "In the field",
  title: "Made for the way erection jobs run",
  items: [
    {
      icon: "hardhat",
      title: "For the trailer and the deck",
      text: "The project manager sees the daily report on the job the same day, next to the schedule and the loads it refers to.",
      note: "Saving without a signal covers daily reports and photos. The rest of the app needs a connection.",
    },
    {
      icon: "lifts",
      title: "Lift plans with the checks done",
      text: "Draft, review and issue crane lift plans, checked against the load chart and the lift path.",
      note: "A planning aid; the operator still works from the crane's own chart.",
    },
    {
      icon: "drawings",
      title: "Your data stays yours",
      text: "Every company gets its own workspace and its own database, with an encrypted off-site backup taken once a day.",
      note: "That describes current practice. It is not a recovery-time commitment; the terms have the details.",
    },
  ] as const satisfies readonly { icon: IconName; title: string; text: string; note: string }[],
};

export const PRICING = {
  id: "pricing",
  eyebrow: "Pricing",
  title: "Priced by the seat",
  note: `A seat is one person in the office. Foremen and crew sign in free, up to ${FIELD_SEATS} for each seat. Yearly is the price of ten months. US dollars, before sales tax.`,
  plans: [
    {
      name: "Pro",
      price: "$79",
      per: "/ month",
      blurb: "One project manager running their own jobs.",
      features: [
        "1 office seat",
        `${FIELD_SEATS} field sign-ins free`,
        "Financials, schedule of values and pay applications",
        "Assistant that answers from your job data",
      ],
      cta: { label: "Start a trial", href: SIGNUP },
      featured: false,
    },
    {
      name: "Team",
      price: "$59",
      per: "/ seat / month",
      blurb: "The office, the yard and the field on the same jobs.",
      features: [
        "From 3 seats",
        `${FIELD_SEATS} field sign-ins free with each`,
        "Financials, schedule of values and pay applications",
        "3D model workspace",
        "Assistant that answers from your job data",
      ],
      cta: { label: `Start a ${TRIAL_DAYS}-day trial`, href: SIGNUP },
      featured: true,
    },
    {
      name: "Enterprise",
      price: "$89",
      per: "/ seat / month",
      blurb: "Larger contractors that connect it to their other systems.",
      features: [
        "From 10 seats",
        `${FIELD_SEATS} field sign-ins free with each`,
        "Everything in Team",
        "API, webhooks and integrations",
      ],
      cta: { label: "Start a trial", href: SIGNUP },
      featured: false,
    },
  ],
  badge: "Office, yard and field",
};

export const FINAL = {
  title: ["Put your next job", "on it"],
  lead: "Set up a job, bring in the schedule and the drawing log, and see what the look-ahead tells you on Monday.",
  primary: { label: `Start a ${TRIAL_DAYS}-day trial`, href: SIGNUP },
  secondary: { label: "Sign in", href: SIGNIN },
};

export const FOOTER = {
  blurb: SLOGAN,
  columns: [
    {
      title: "Product",
      // FEATURE_LINKS in server/platform/featureLinks.ts
      links: [
        { label: "Daily reports", href: "/steel-erection-daily-reports" },
        { label: "Lift plans", href: "/crane-lift-plans" },
        { label: "Look-ahead", href: "/steel-erection-look-ahead-schedule" },
        { label: "Pay applications", href: "/steel-subcontractor-pay-applications" },
        { label: "Crew hours", href: "/ironworker-crew-timesheets" },
      ],
    },
    {
      title: "Account",
      links: [
        { label: "Start a trial", href: SIGNUP },
        { label: "Sign in", href: SIGNIN },
      ],
    },
    {
      title: "Legal",
      links: [
        { label: "Terms", href: "/legal/terms" },
        { label: "Privacy", href: "/legal/privacy" },
        { label: "Data processing", href: "/legal/dpa" },
      ],
    },
  ],
  legal: `© ${new Date().getFullYear()} SteelBuild Pro`,
  legalLinks: [
    { label: "Terms", href: "/legal/terms" },
    { label: "Privacy", href: "/legal/privacy" },
  ],
};
