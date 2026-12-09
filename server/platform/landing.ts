import { FEATURE_LINKS } from "./featureLinks";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  SOCIAL_IMAGE_ALT,
  SOCIAL_IMAGE_PATH,
  structuredData,
} from "./seo";
import { DEFAULT_PLANS, FIELD_SEATS_PER_SEAT } from "../../shared/plans";
import { escapeHtml } from "../services/mail";

/**
 * The public front page at the platform address. Server-rendered HTML and CSS with no script: the
 * billing toggle and the screen picker are radio buttons. The page is sent with its own Content-Security-Policy (see
 * landingPolicy) that adds only same-origin fonts and images.
 *
 * The look follows the owner's design of 2026-11-29: graphite plate, gold, Barlow Condensed
 * capitals and the SteelBuild Pro badge.
 *
 * Everything the page says about the product is read from the code where it can be (plan seats and
 * modules come from shared/plans.ts). The example job in the drawings and tables is invented.
 *
 * The product screens in client/public/site/screens are real screenshots, cropped so that no
 * customer's company, job or contract figures show, with the names on the daily report replaced
 * by made-up ones. Replace them only with screenshots that are safe to publish in the same way.
 */
const e = escapeHtml;

/**
 * List prices in US dollars, shown on the page. Stripe is what actually charges: when a price changes
 * there, change it here too. `year` is the price of twelve months paid at once.
 */
export const LIST_PRICES: Record<
  "pro" | "team" | "enterprise",
  { month: number; year: number }
> = {
  pro: { month: 79, year: 790 },
  team: { month: 59, year: 590 },
  enterprise: { month: 89, year: 890 },
};

export type LandingOptions = {
  /** Signup is switched on for this server. */
  signupOpen: boolean;
  /** Signup asks for an access code, so a visitor has to get one from us first. */
  needsCode: boolean;
  trialDays: number;
  contactEmail: string;
  /** https://host of this page, so link previews can fetch the image. */
  origin?: string;
  /** https://host search engines are told is the real address; defaults to `origin`. */
  canonicalOrigin?: string | null;
};

/** Fonts and images from this origin only; still no script, no frames, no outside requests. */
export const landingPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

// ---------------------------------------------------------------------------------------------
// The page.
// ---------------------------------------------------------------------------------------------
const FONT = (family: string, weight: number, file: string) =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(/site/fonts/${file}.woff2) format("woff2")}`;

/** The old product-screen picker CSS, kept so LANDING_CSS (shared with the feature pages) is unchanged. */
const SHOT_CSS = `
#shot-schedule:checked~.toggle-row label[for=shot-schedule],#shot-model:checked~.toggle-row label[for=shot-model],#shot-report:checked~.toggle-row label[for=shot-report],#shot-overview:checked~.toggle-row label[for=shot-overview]{background:var(--gold);color:#14110A}
#shot-schedule:focus-visible~.toggle-row label[for=shot-schedule],#shot-model:focus-visible~.toggle-row label[for=shot-model],#shot-report:focus-visible~.toggle-row label[for=shot-report],#shot-overview:focus-visible~.toggle-row label[for=shot-overview]{outline:2px solid #fff;outline-offset:3px}
.shots{margin-top:1.25rem}
.shot{display:none}
#shot-schedule:checked~.shots .shot-schedule,#shot-model:checked~.shots .shot-model,#shot-report:checked~.shots .shot-report,#shot-overview:checked~.shots .shot-overview{display:block}
.shot img{display:block;width:100%;height:auto;background:#fff}
.shot-report img{max-width:47.5rem;margin-inline:auto}
#screens .toggle{flex-wrap:wrap}
`;

export const LANDING_CSS = `
${FONT("Barlow", 400, "barlow-latin-400")}
${FONT("Barlow", 500, "barlow-latin-500")}
${FONT("Barlow", 600, "barlow-latin-600")}
${FONT("Barlow Condensed", 500, "barlow-condensed-latin-500")}
${FONT("Barlow Condensed", 600, "barlow-condensed-latin-600")}
${FONT("Barlow Condensed", 700, "barlow-condensed-latin-700")}
:root{--bg:#0B0E11;--band:#10141A;--panel:#12161B;--rule:#1F252C;--edge:#2A313A;--text:#E8EAED;--bright:#F2F3F5;--soft:#B8C0CA;--muted:#9AA3AE;--dim:#8E98A4;--gold:#D4AF5A;--orange:#E5793B;--orange2:#F0915A;--blue:#8FAED0;
--cond:"Barlow Condensed","Arial Narrow",Impact,sans-serif;--body:Barlow,system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth;scroll-padding-top:5.5rem}
body{margin:0;background:var(--bg);color:var(--text);font:400 1.0625rem/1.6 var(--body);-webkit-font-smoothing:antialiased}
a{color:var(--gold);text-underline-offset:.18em}a:hover{color:#EBCB7C}
a:focus-visible,label:focus-visible{outline:2px solid var(--gold);outline-offset:3px}
p{margin:0}
.wrap{max-width:75rem;margin:0 auto;padding-inline:2rem}
.h{font-family:var(--cond);font-weight:600;text-transform:uppercase;letter-spacing:.02em;line-height:1;margin:0;color:var(--bright);text-wrap:balance}
h1.h{font-size:clamp(3.4rem,7.4vw,6.5rem);font-weight:700;line-height:.92}
h1 em{font-style:normal;color:var(--gold)}
h2.h{font-size:clamp(2.5rem,4.6vw,3.875rem)}
.eye{font:600 .875rem/1.2 var(--cond);letter-spacing:.22em;text-transform:uppercase;color:var(--gold);display:flex;align-items:center;gap:.875rem;margin:0 0 1.375rem}
.eye::before{content:"";width:2.25rem;height:2px;background:var(--gold);flex:none}
.lede{color:var(--soft);max-width:35rem}
.plate{background-color:var(--band);background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.022) 0 2px,transparent 2px 14px),repeating-linear-gradient(-45deg,rgba(255,255,255,.022) 0 2px,transparent 2px 14px)}
.band{border-bottom:1px solid var(--rule)}
.band>.wrap{padding-block:7rem}
.bolt{position:absolute;width:9px;height:9px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#F0D58A,#8C6A22);box-shadow:0 0 0 1px var(--bg)}
.bolt.tl{top:8px;left:8px}.bolt.tr{top:8px;right:8px}.bolt.bl{bottom:8px;left:8px}.bolt.br{bottom:8px;right:8px}
.skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:1rem;background:var(--panel);padding:.5rem .75rem;z-index:20}

.btn{display:inline-flex;align-items:center;justify-content:center;min-height:3rem;padding:0 1.625rem;font:600 1.0625rem/1 var(--cond);letter-spacing:.12em;text-transform:uppercase;text-decoration:none;border-radius:2px;text-align:center}
.btn.go{background:linear-gradient(180deg,#E2BF68,#B8923C);color:#14110A}.btn.go:hover{color:#14110A;filter:brightness(1.08)}
.btn.line{border:1px solid #4A535E;color:var(--text)}.btn.line:hover{border-color:var(--gold);color:#fff}
.btn.wide{width:100%}
.btn.small{min-height:2.75rem;padding:0 1.25rem;font-size:.9375rem}

.top{position:sticky;top:0;z-index:10;background:rgba(11,14,17,.94);border-bottom:1px solid var(--rule)}
.top .wrap{display:flex;align-items:center;gap:.75rem 1.75rem;padding-block:.625rem}
.logo{display:block;margin-right:auto;line-height:0}
.logo img{height:4rem;width:auto;display:block}
.top nav{display:flex;align-items:center;gap:.25rem 1.75rem}
.top nav a{color:var(--soft);text-decoration:none;font-size:.9375rem;font-weight:500;padding:.75rem .25rem}
.top nav a:hover{color:#fff}

.hero .wrap{display:grid;grid-template-columns:minmax(0,11fr) minmax(0,12fr);gap:3.5rem 4rem;align-items:center;padding-block:5rem 5.5rem}
.hero .lede{margin-top:1.875rem;font-size:1.1875rem;max-width:33.75rem}
.cta{display:flex;flex-wrap:wrap;gap:.875rem;margin-top:2.375rem}
.fine{margin-top:1.375rem;font-size:.90625rem;color:var(--dim);max-width:29rem}
.sheet{position:relative;margin:0;background:var(--panel);border:1px solid var(--edge);padding:1.375rem 1.375rem 1.125rem;box-shadow:0 30px 60px rgba(0,0,0,.5)}
.sheet figcaption{margin-top:.875rem;padding-top:.875rem;border-top:1px solid var(--edge);font-size:.90625rem;color:var(--muted)}
.plan{display:block;width:100%;height:auto;font-family:var(--body)}
.plan .grid{stroke:#333C46;stroke-width:1;stroke-dasharray:3 4;fill:none}
.plan .bub{fill:var(--panel);stroke:#5B6672;stroke-width:1}
.plan .bt{font-weight:500;font-size:14px;fill:var(--muted)}
.plan .dim{stroke:#5B6672;stroke-width:1;fill:none}
.plan .dt,.plan .mk{font-size:11.5px;fill:var(--dim)}
.plan .mk{paint-order:stroke;stroke:var(--panel);stroke-width:4px}
.plan .zone{fill:none}
.plan .z2{fill:rgba(212,175,90,.16)}
.plan .z4{fill:rgba(229,121,59,.1)}
.plan .zl{font-size:13px;font-weight:600}
.plan .s1{fill:#DDE1E6}.plan .s2{fill:var(--gold)}.plan .s3{fill:var(--blue)}.plan .s4{fill:var(--orange2)}
.plan .m,.plan .col{fill:none;stroke:#DDE1E6;stroke-width:3;stroke-linecap:butt}
.plan .col{stroke-width:2.4}
.plan .site{stroke:#6F8FB3;stroke-width:2}
.plan .col.site{stroke:#6F8FB3}
.plan .out{stroke:var(--orange);stroke-width:1.6;stroke-dasharray:6 5}
.plan .yard{stroke:#8C7A45;stroke-width:1.6;stroke-dasharray:5 5}
.plan .set{stroke:var(--gold);animation:set .5s ease-out both;animation-delay:calc(.7s + var(--i)*.19s)}
@keyframes set{from{stroke:#8C7A45;stroke-width:1.6;stroke-dasharray:5 5}55%{stroke:#FFE9A8;stroke-width:4.6;stroke-dasharray:none}to{stroke:var(--gold);stroke-width:3;stroke-dasharray:none}}
.plan .cloud,.plan .lead{fill:none;stroke:var(--orange);stroke-width:1.5}
.plan .delta{fill:var(--panel);stroke:var(--orange);stroke-width:1.2}
.plan .dn{font-size:10px;font-weight:600;fill:var(--orange2)}
.plan .note{font-size:13.5px;font-weight:600;fill:var(--orange2);paint-order:stroke;stroke:var(--panel);stroke-width:5px;stroke-linejoin:round}
.plan .note.sub{font-weight:400;font-size:12.5px;fill:var(--soft)}
.plan .tb rect,.plan .tb path{fill:var(--panel);stroke:#3A424C;stroke-width:1}
.plan .tl{font-size:8.5px;fill:var(--dim)}
.plan .tv{font-size:11.5px;font-weight:500;fill:var(--soft)}

.strip{background:var(--band);border-block:1px solid var(--rule)}
.strip .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.625rem 1.75rem;padding-block:1.5rem;font:500 1rem/1 var(--cond);letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}

.split{display:grid;grid-template-columns:minmax(0,9fr) minmax(0,14fr);gap:3.5rem 4rem;align-items:start}
.split .lede{margin:1.625rem 0 2.125rem}
.points{border-top:1px solid var(--edge)}
.points>div{padding:1.25rem 0 1.375rem;border-bottom:1px solid var(--edge)}
.points h3,.cols h4,.qa h3{margin:0 0 .375rem;font:600 1rem/1.4 var(--body);color:var(--text)}
.points p,.cols p{font-size:.9375rem;line-height:1.55;color:var(--muted)}

.la{background:var(--panel);border:1px solid var(--edge)}
.la-head{display:grid;grid-template-columns:repeat(3,1fr);padding:1rem 1.5rem;border-bottom:1px solid var(--edge);font:500 .875rem/1 var(--cond);letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
.la-row{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.25rem 1.25rem;padding:1.25rem 1.5rem}
.la-row+.la-row{border-top:1px solid var(--rule)}
.la-name{color:var(--muted);font-size:.9375rem;white-space:nowrap}
.la-name strong{color:var(--text);font-weight:600;font-size:1.0625rem;margin-right:.5rem}
.la-state{font-size:.9375rem;text-align:right;text-wrap:balance}
.la-state em{font-style:normal;color:var(--blue)}
.la-state b{color:var(--orange2);font-weight:600;margin-right:.5rem}
.la-state span{color:var(--orange2)}
.la-track{grid-column:1/-1;display:grid;grid-template-columns:repeat(15,1fr);height:10px;margin-top:.5rem;background:#1B2128}
.la-track i{background:var(--blue)}
.held .la-track i{background:repeating-linear-gradient(-45deg,#E5793B 0 6px,#7A3A18 6px 12px)}

.two{margin-top:3.5rem;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid var(--edge);background:var(--panel)}
.two>div{padding:2.25rem 2.25rem 1.5rem}
.two>div+div{border-left:1px solid var(--edge);background:#171C22;position:relative}
.two h3{font:600 1.75rem/1 var(--cond);letter-spacing:.02em;text-transform:uppercase;margin:0 0 1.5rem;padding-bottom:1rem;border-bottom:2px solid #4A535E;color:var(--soft)}
.two>div+div h3{color:var(--gold);border-color:var(--gold)}
.two ul{list-style:none;margin:0;padding:0}
.two li{position:relative;padding:0 0 1.125rem 1.75rem;font-size:1rem;line-height:1.5;color:var(--muted)}
.two>div+div li{color:var(--soft)}
.two li::before{content:"";position:absolute;left:0;top:.7em;width:.875rem;height:2px;background:#4A535E}
.two>div+div li::before{background:var(--gold)}

.cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2.5rem 3rem;margin-top:3.5rem}
.cols h3{font:600 1.75rem/1 var(--cond);letter-spacing:.02em;text-transform:uppercase;color:var(--gold);margin:0 0 1.5rem;padding-bottom:1rem;border-bottom:2px solid var(--gold)}
.cols p{margin-bottom:1.375rem}

.light{background:#E9ECEF;color:#14181D;border-bottom:0}
.light .h{color:#14181D}
.light .eye{color:#7A5A12}.light .eye::before{background:#7A5A12}
.light a{color:#7A5A12}
.pay-top{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:2rem 4.5rem;align-items:start;margin-bottom:3.5rem;color:#38414B}
.pay-top ul{margin:1.125rem 0 0;padding-left:1.25rem;display:grid;gap:.5rem;font-size:1rem}
.sheet-scroll{overflow-x:auto;background:#fff;border:1px solid #B9C0C8;box-shadow:0 18px 40px rgba(20,24,29,.12)}
.g703{width:100%;min-width:56rem;border-collapse:collapse;font-size:.9375rem;font-variant-numeric:tabular-nums}
.g703 caption{caption-side:bottom;text-align:left;padding:.875rem .75rem;font-size:.90625rem;color:#4A535E;border-top:1px solid #DDE1E6}
.g703 th,.g703 td{padding:.8125rem .75rem;text-align:right;white-space:nowrap;border-bottom:1px solid #DDE1E6}
.g703 thead th{background:#14181D;color:#DDE1E6;font:500 .8125rem/1.2 var(--cond);letter-spacing:.12em;text-transform:uppercase;border-bottom:0}
.g703 th[scope=row],.g703 thead th:nth-child(2),.g703 td:first-child,.g703 thead th:first-child{text-align:left}
.g703 th[scope=row]{font-weight:600}
.g703 td.hl{background:#F4E7BF;font-weight:600}
.g703 tbody tr:last-child th,.g703 tbody tr:last-child td{border-bottom:2px solid #14181D}
.g703 tfoot td,.g703 tfoot th{font-weight:600;background:#F3F5F7;border-bottom:0}

.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.75rem}
.card{background:var(--panel);border:1px solid var(--edge);border-top:2px solid var(--gold);padding:2.125rem 2rem 1.75rem}
.card h3{font:600 1.875rem/1 var(--cond);letter-spacing:.02em;text-transform:uppercase;color:var(--bright);margin:0 0 1rem}
.card p{color:var(--soft);font-size:1rem}
.card small{display:block;margin-top:1rem;font-size:.90625rem;color:var(--muted)}

.steps{counter-reset:step;list-style:none;margin:3.5rem 0 0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2rem 3rem}
.steps li{counter-increment:step;border-top:1px solid var(--edge);padding-top:1.5rem}
.steps li::before{content:counter(step);display:block;font:700 4rem/.9 var(--cond);color:var(--gold);margin-bottom:1rem}
.steps h3{font:600 1.5rem/1.05 var(--cond);letter-spacing:.02em;text-transform:uppercase;color:var(--bright);margin:0 0 .625rem}
.steps p{color:var(--muted);font-size:1rem}
.start-cta{margin-top:3rem;display:flex;flex-wrap:wrap;align-items:center;gap:1rem 1.5rem}
.start-cta span{color:var(--dim);font-size:.9375rem}

.price-top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:1.75rem 3rem}
.price-top .lede{margin-top:1.25rem;max-width:29rem}
.bill{position:absolute;opacity:0;pointer-events:none}
.toggle-row{display:flex;flex-wrap:wrap;align-items:center;gap:.875rem 1.125rem;margin-top:2.25rem}
.toggle{display:inline-flex;border:1px solid #4A535E;border-radius:2px}
.toggle label{display:flex;align-items:center;min-height:2.75rem;padding:0 1.375rem;cursor:pointer;font:600 .9375rem/1 var(--cond);letter-spacing:.14em;text-transform:uppercase;color:var(--soft)}
#bill-month:checked~.toggle-row label[for=bill-month],#bill-year:checked~.toggle-row label[for=bill-year]{background:var(--gold);color:#14110A}
#bill-month:focus-visible~.toggle-row label[for=bill-month],#bill-year:focus-visible~.toggle-row label[for=bill-year]{outline:2px solid #fff;outline-offset:3px}
.toggle-note{font-size:.90625rem;color:var(--muted)}${SHOT_CSS}
.plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.5rem;margin-top:2.25rem;align-items:stretch}
.plan-col{position:relative;display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--edge);padding:2.25rem 2rem}
.plan-col.featured{background:#171C22;border-color:var(--gold)}
.plan-col h3{font:600 2.125rem/1 var(--cond);letter-spacing:.02em;text-transform:uppercase;color:var(--bright);margin:0}
.plan-col.featured h3{color:var(--gold)}
.plan-for{margin:.625rem 0 1.625rem;font-size:.96875rem;color:var(--muted);min-height:3.1em}
.price{color:var(--muted);font-size:.9375rem}
.price b{font:700 4.25rem/1 var(--cond);color:var(--bright);margin-right:.5rem}
.yr{display:none}
#bill-year:checked~.plans .yr{display:block}
#bill-year:checked~.plans .mo{display:none}
.seats{margin:.75rem 0 1.625rem;padding-bottom:1.625rem;border-bottom:1px solid var(--edge);font-weight:600;font-size:.96875rem}
.plan-col ul{margin:0 0 2rem;padding-left:1.25rem;display:grid;gap:.625rem;font-size:.96875rem;color:var(--soft)}
.plan-col .btn{margin-top:auto}
.every{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem 3.5rem;margin-top:2.25rem;font-size:.96875rem;color:var(--muted)}
.every strong{color:var(--text);font-weight:600}

.qa-wrap{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,9fr);gap:2.5rem 4.5rem}
.qa{border-top:1px solid var(--edge)}
.qa>div{padding:1.5rem 0 1.625rem;border-bottom:1px solid var(--edge)}
.qa h3{font-size:1.125rem}
.qa p{font-size:1rem;color:var(--muted);max-width:42rem}

.close .wrap{display:flex;flex-direction:column;align-items:center;text-align:center;padding-block:7rem 6.5rem}
.close img{width:15rem;max-width:70%;height:auto}
.close h2.h{margin-top:2.25rem;font-size:clamp(2.9rem,6vw,5.25rem);font-weight:700}
.close .lede{margin:1.5rem 0 2.25rem;max-width:32.5rem;font-size:1.1875rem}
.close .cta{justify-content:center;margin-top:0}
.from{margin-top:3.5rem;padding-top:1.75rem;border-top:1px solid var(--edge);max-width:35rem;font-size:.9375rem;color:var(--muted)}
footer .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.5rem 2rem;padding-block:1.25rem;font-size:.90625rem;color:var(--dim)}
footer nav{display:flex;flex-wrap:wrap;gap:.25rem 1.75rem}
footer a{color:var(--soft);text-decoration:none;padding:.5rem 0}footer a:hover{color:#fff}

@media (max-width:66rem){
.top nav .link{display:none}
.hero .wrap,.split,.pay-top,.qa-wrap{grid-template-columns:minmax(0,1fr)}
.hero .wrap{padding-block:3.5rem 4rem}
.band>.wrap{padding-block:4.5rem}
.cols,.cards,.steps,.plans{grid-template-columns:minmax(0,1fr)}
.cards,.plans{gap:1.25rem}
.plan-for{min-height:0}
}
@media (max-width:46rem){
body{font-size:1rem}
.wrap{padding-inline:1.25rem}
.logo img{height:2.75rem}
.top nav{gap:.5rem}
.top .btn.small{padding:0 .875rem;letter-spacing:.08em}
.two,.every{grid-template-columns:minmax(0,1fr)}
.two>div{padding:1.75rem 1.25rem 1rem}
.two>div+div{border-left:0;border-top:1px solid var(--edge)}
.sheet{padding:.875rem .875rem .75rem;overflow-x:auto}
.sheet .plan{width:38rem;max-width:none}
.sheet figcaption{position:sticky;left:0;max-width:calc(100vw - 4.5rem)}
.la-head{padding:.75rem 1rem;font-size:.75rem;letter-spacing:.1em}
.la-row{grid-template-columns:minmax(0,1fr);padding:1rem}
.la-name{white-space:normal}
.la-state{text-align:left}
.strip .wrap{justify-content:flex-start}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.plan .set{animation:none}}
`;

/** How a visitor gets in, worded for whether signup is open. The feature pages end with the same words. */
export function accessWording(options: LandingOptions) {
  const { trialDays, contactEmail } = options;
  const selfServe = options.signupOpen && !options.needsCode;
  const mail = `mailto:${e(contactEmail)}?subject=${encodeURIComponent("SteelBuild Pro access")}`;
  const primaryLabel = selfServe
    ? `Start a ${trialDays}-day trial`
    : "Ask for access";
  const primaryHref = selfServe ? "/signup" : mail;
  const primary = `<a class="btn go" href="${primaryHref}">${primaryLabel}</a>`;
  const fine = selfServe
    ? `No card to start. The trial has every module and ${DEFAULT_PLANS.trial.seats} seats.`
    : options.signupOpen
      ? `We are bringing steel contractors on a few at a time. Already have an access code? <a href="/signup">Create your workspace</a>.`
      : `We are bringing steel contractors on a few at a time. Write to <a href="${mail}">${e(contactEmail)}</a>.`;
  return { selfServe, mail, primary, fine };
}

// =============================================================================================
// The 2026-12 front page: the owner's bright "Executive" design, ported to server-rendered HTML
// with no script. Fonts are self-hosted; the billing toggle, the product gallery and the mobile
// menu are radio buttons and a checkbox. Pricing comes from shared/plans.ts; the sign-in, sign-up
// and contact links follow the server's own signup state. The screenshots in /site/screens are
// real app views cropped so no customer's company, job or figures show, with the daily report a
// fully fictional sample; replace them only with images that are safe to publish the same way.
// =============================================================================================

const INTER = [400, 500, 600, 700, 800]
  .map(
    w =>
      `@font-face{font-family:"Inter";font-weight:${w};font-style:normal;font-display:swap;src:url(/site/fonts/inter-latin-${w}.woff2) format("woff2")}`
  )
  .join("\n");
const PLEX = [400, 500]
  .map(
    w =>
      `@font-face{font-family:"IBM Plex Mono";font-weight:${w};font-style:normal;font-display:swap;src:url(/site/fonts/plex-mono-latin-${w}.woff2) format("woff2")}`
  )
  .join("\n");

/** No-script interactions: radios drive the gallery and billing, a checkbox drives the mobile menu. */
const SITE_TOGGLES = `
.nav-cb,.screen-radio,.bill-radio{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;clip:rect(0 0 0 0);pointer-events:none}
.product-browser{display:none}
#screen-schedule:checked~.product-panels .panel-schedule,#screen-overview:checked~.product-panels .panel-overview,#screen-report:checked~.product-panels .panel-report,#screen-model:checked~.product-panels .panel-model{display:block}
#screen-schedule:checked~.product-tabs label[for=screen-schedule],#screen-overview:checked~.product-tabs label[for=screen-overview],#screen-report:checked~.product-tabs label[for=screen-report],#screen-model:checked~.product-tabs label[for=screen-model]{background:var(--white);color:var(--blue);border-color:var(--line);box-shadow:0 2px 5px #1018280b;font-weight:600}
.product-image-wrap.is-report{display:block;max-height:680px;overflow-y:auto;overscroll-behavior:contain}
.product-image-wrap.is-report img{max-height:none}
.yr{display:none}
#bill-yearly:checked~.pricing-heading .yr,#bill-yearly:checked~.pricing-grid .yr{display:inline}
#bill-yearly:checked~.pricing-heading .mo,#bill-yearly:checked~.pricing-grid .mo{display:none}
#bill-monthly:checked~.pricing-heading .billing-switch label[for=bill-monthly],#bill-yearly:checked~.pricing-heading .billing-switch label[for=bill-yearly]{background:var(--white);color:var(--ink);border-color:var(--line);box-shadow:0 1px 4px #1018280a}
.menu-toggle{cursor:pointer}
#nav-toggle:checked~.primary-nav{display:flex}
@media (min-width:1001px){.nav-cb,.menu-toggle{display:none}.primary-nav{display:flex}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.button:hover,.text-link:hover .icon{transform:none}}
`;

/** The whole stylesheet for the front page: self-hosted fonts, the design's CSS, then the toggles. */
export const SITE_CSS = `${INTER}\n${PLEX}\n@charset "UTF-8";

:root {
  --ink: #101828;
  --ink-2: #344054;
  --blue: #1f3a5f;
  --blue-dark: #1f3a5f;
  --accent: #3b6a9a;
  --muted: #5d6b7e;
  --white: #fff;
  --paper: #f5f6f8;
  --line: #e3e7ec;
  --graphite: #0b0e11;
  --soft: #eaf0f7;
  --amber: #f5bb00;
  --green: #147a3b;
  --radius: 8px;
  --font: "Inter", sans-serif;
  --display: "Inter", sans-serif;
  --mono: "IBM Plex Mono", monospace;
}

* { box-sizing: border-box; }
html { scroll-padding-top: 100px; }
body { margin: 0; color: var(--ink); background: var(--white); font-family: var(--font); font-size: 16px; line-height: 1.65; -webkit-font-smoothing: antialiased; }
button, input { font: inherit; }
button, a { -webkit-tap-highlight-color: transparent; }
a { color: inherit; text-decoration: none; }
button { cursor: pointer; }
img { display: block; max-width: 100%; }
button, a { transition: background-color .2s, color .2s, border-color .2s, box-shadow .2s, transform .2s; }
::selection { background: var(--soft); color: var(--ink); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 5px; border-radius: 3px; }
p, h1, h2, h3, h4 { text-wrap: pretty; }
p { margin: 0 0 20px; color: var(--muted); }
h1, h2, h3, h4 { font-family: var(--display); margin: 0; }
h2 { font-size: clamp(34px, 3.3vw, 46px); font-weight: 650; letter-spacing: -1.8px; line-height: 1.22; }
h3 { line-height: 1.35; }
.container { width: min(1240px, calc(100% - 112px)); margin: 0 auto; }
.section { padding: 105px 0; }
.icon { display: inline-block; width: 21px; height: 21px; flex-shrink: 0; fill: none; stroke: currentColor; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; vertical-align: middle; }
.icon-definitions { position: absolute; width: 0; height: 0; overflow: hidden; }
.skip-link { position: fixed; top: 12px; left: 15px; z-index: 200; transform: translateY(-180%); padding: 12px 20px; background: var(--white); border: 2px solid var(--blue); border-radius: 6px; }
.skip-link:focus { transform: translateY(0); }
.button { display: inline-flex; align-items: center; justify-content: center; gap: 22px; min-height: 52px; padding: 13px 22px; font-size: 14px; font-weight: 650; border-radius: 6px; border: 1px solid transparent; white-space: nowrap; line-height: 1.4; }
.button:hover { transform: translateY(-2px); }
.button:active { transform: translateY(0); }
.button-primary { background: var(--blue); color: var(--white); }
.button-primary:hover { background: #162b47; box-shadow: 0 5px 18px #1f3a5f20; }
.button-small { min-height: 42px; padding: 10px 16px; gap: 16px; font-size: 14px; }
.button-small .icon { width: 17px; height: 17px; }
.button-light { background: var(--white); color: var(--ink); border-color: var(--line); gap: 11px; }
.button-light:hover, .button-outline:hover { background: var(--soft); border-color: #cdd3db; }
.button-white { color: var(--ink); background: var(--white); }
.button-white:hover { background: var(--soft); }
.button-outline { border-color: #cdd3db; color: var(--ink); background: transparent; }
.text-link { display: inline-flex; align-items: center; gap: 15px; color: var(--blue); font-weight: 600; font-size: 14px; line-height: 1.6; }
.text-link:hover { color: var(--accent); }
.text-link:hover .icon { transform: translateX(3px); }
.eyebrow, .section-kicker { font-size: 11px; letter-spacing: 1.8px; font-weight: 700; color: var(--blue); line-height: 1.5; }
.eyebrow { display: flex; align-items: center; gap: 11px; margin-bottom: 24px; }
.eyebrow-line { width: 23px; height: 2px; background: var(--accent); flex-shrink: 0; }
.section-kicker { display: block; margin-bottom: 20px; }

/* Preserve the steady navigation and image-led editorial hero. */
.site-header { position: sticky; top: 0; z-index: 80; background: #ffffffed; backdrop-filter: blur(14px); border-bottom: 1px solid var(--line); transition: box-shadow .2s; }
.site-header.is-scrolled { box-shadow: 0 4px 20px #1018280a; }
.header-inner { min-height: 90px; display: flex; align-items: center; justify-content: space-between; gap: 36px; }
.brand { display: inline-flex; align-items: center; gap: 12px; white-space: nowrap; }
.brand img { width: 58px; height: auto; }
.brand > span { font-family: var(--display); font-size: 20px; font-weight: 800; letter-spacing: -.8px; }
.brand-pro { font-weight: 500; }
.primary-nav { display: flex; align-items: center; gap: 27px; font-size: 14px; font-weight: 550; }
.primary-nav > a { color: var(--ink-2); padding: 12px 0; }
.primary-nav > a:hover { color: var(--blue); }
.nav-actions { display: flex; align-items: center; gap: 25px; margin-left: 14px; }
.sign-in { font-weight: 650; }
.sign-in:hover { color: var(--accent); }
.menu-toggle { display: none; }
.hero { padding: 66px 0 69px; background: var(--paper); overflow: hidden; }
.hero-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 48px; align-items: center; }
.hero-copy { padding: 8px 0; min-width: 0; }
h1 { font-size: clamp(56px, 5.35vw, 76px); font-weight: 650; letter-spacing: -3.8px; line-height: 1.08; margin-bottom: 25px; }
h1 > span { color: var(--blue); }
.hero-description { font-size: 18px; line-height: 1.55; margin-bottom: 13px; font-weight: 450; color: var(--ink-2); max-width: 440px; }
.hero-support { font-size: 14px; line-height: 1.7; max-width: 420px; margin-bottom: 27px; }
.hero-actions { display: flex; gap: 12px; flex-wrap: wrap; }
.hero-actions > .button { max-width: 100%; white-space: normal; text-align: center; }
.play-icon { width: 15px; height: 15px; }
.trial-note { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--muted); margin-top: 18px; }
.trial-note .icon { width: 15px; height: 15px; color: var(--blue); }
.access-note { font-size: 12px; margin: 18px 0 0; color: var(--muted); }
.access-note a { text-decoration: underline; text-underline-offset: 3px; color: var(--blue); }
.hero-visual { position: relative; height: 518px; margin-left: 17px; min-width: 0; }
.hero-photo { width: 100%; height: 100%; object-fit: cover; object-position: 49% center; border-radius: 12px; }
.hero-visual::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, #0b0e1121 0%, transparent 30%, transparent 65%, #0b0e1159 100%); border-radius: 12px; pointer-events: none; }
.photo-topline { position: absolute; top: 25px; left: 26px; right: 20px; width: fit-content; max-width: calc(100% - 46px); z-index: 1; display: flex; align-items: center; gap: 10px; color: var(--white); background: #0b0e11ed; padding: 7px 10px; border-radius: 4px; font-size: 11px; letter-spacing: 1.2px; font-weight: 600; line-height: 1.5; }
.photo-line { width: 21px; height: 1px; background: var(--amber); flex-shrink: 0; }
.hero-app-preview { position: absolute; z-index: 2; left: -28px; bottom: 27px; width: min(450px, calc(100% - 12px)); display: block; background: var(--white); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: 0 16px 45px #0b0e1126; overflow: hidden; }
.hero-app-preview:hover { border-color: var(--accent); box-shadow: 0 18px 48px #0b0e1133; }
.app-preview-top { display: flex; align-items: center; gap: 9px; padding: 12px 15px; min-height: 46px; background: var(--graphite); color: var(--white); font-size: 12px; font-weight: 600; line-height: 1.5; }
.app-preview-top .icon { width: 17px; height: 17px; color: var(--amber); }
.app-preview-top > span:not(.app-live-label) { min-width: 0; }
.app-live-label { margin-left: auto; flex-shrink: 0; color: var(--amber); font-size: 11px; font-weight: 500; letter-spacing: .1px; }
.hero-app-preview > img { width: 100%; min-width: 0; height: auto; aspect-ratio: 1800 / 793; object-fit: contain; background: var(--white); }
.app-preview-bottom { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 15px; border-top: 1px solid var(--line); color: var(--blue); font-size: 12px; font-weight: 550; line-height: 1.55; }
.app-preview-bottom .icon { width: 17px; height: 17px; }
.capability-strip { border-bottom: 1px solid var(--line); background: var(--white); }
.capability-inner { display: flex; justify-content: space-between; align-items: center; min-height: 88px; gap: 20px; }
.capability-inner > p { font-size: 14px; line-height: 1.55; margin: 0 25px 0 0; color: var(--muted); }
.capability-inner > p strong { display: block; font-weight: 600; color: var(--ink-2); }
.capability-inner > div { display: flex; align-items: center; gap: 10px; color: var(--ink-2); font-size: 14px; font-weight: 500; }
.capability-inner .icon { color: var(--accent); width: 18px; height: 18px; }

/* Connected project work uses the actual overview, not invented UI. */
.lookahead-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); gap: 85px; align-items: center; }
.lookahead-copy > h2 { margin-bottom: 23px; }
.lookahead-copy > p { max-width: 425px; font-size: 15px; }
.blocker-list { margin: 31px 0 25px; }
.blocker-list > div { display: flex; gap: 15px; padding: 17px 0; border-bottom: 1px solid var(--line); }
.blocker-list > div:first-child { padding-top: 0; }
.blocker-list h3 { font-size: 15px; font-weight: 700; margin-bottom: 5px; }
.blocker-list p { font-size: 14px; margin: 0; }
.blocker-icon { background: var(--paper); border-radius: 6px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--accent); }
.blocker-icon .icon { width: 18px; height: 18px; }
.project-record { min-width: 0; border: 1px solid var(--line); border-radius: var(--radius); background: var(--white); box-shadow: 0 12px 32px #1018280a; overflow: hidden; }
.record-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-height: 52px; padding: 13px 20px; background: var(--graphite); color: var(--white); font-size: 12px; line-height: 1.5; }
.record-bar h3, .record-bar strong { font-size: 14px; font-weight: 600; }
.record-bar > span { color: #d0d6dd; font-size: 11px; }
.record-bar > span:not(.app-live-label) { color: var(--white); font-size: 12px; font-weight: 600; }
.record-bar .app-live-label { color: var(--amber); }
.record-bar .icon { color: var(--amber); width: 17px; height: 17px; }
.record-image { display: block; padding: 12px; background: var(--paper); border-bottom: 1px solid var(--line); }
.record-image img { width: 100%; min-width: 0; height: auto; aspect-ratio: 1800 / 575; object-fit: contain; }
.record-image:hover { background: var(--soft); }
.record-insights { padding: 5px 22px; }
.record-insight { display: flex; align-items: flex-start; gap: 16px; padding: 17px 0; border-bottom: 1px solid var(--line); }
.record-insight:last-child { border-bottom: 0; }
.record-insight > span:first-child, .record-insight > .record-code { flex-shrink: 0; min-width: 28px; padding-top: 2px; font-family: var(--mono); font-size: 11px; line-height: 1.6; color: var(--accent); }
.record-insight > div { min-width: 0; }
.record-insight h3, .record-insight h4, .record-insight strong { display: block; font-size: 14px; line-height: 1.45; font-weight: 650; margin: 0 0 4px; color: var(--ink); }
.record-insight p { font-size: 14px; line-height: 1.65; margin: 0; }
.record-note { border-top: 1px solid var(--line); margin: 0; padding: 12px 22px; background: var(--paper); color: var(--muted); font-size: 12px; line-height: 1.6; }

/* Gallery surfaces match the Executive app; each screen keeps its own ratio. */
.product-section { background: var(--paper); padding: 87px 0 65px; }
.product-intro { text-align: center; }
.product-intro h2 { margin: 0 0 14px; }
.product-intro p { font-size: 15px; }
.product-intro .section-kicker { margin-bottom: 16px; }
.product-tabs { display: flex; justify-content: center; gap: 5px; margin: 29px 0; }
.product-tab { display: flex; align-items: center; gap: 8px; border: 1px solid transparent; background: transparent; color: var(--muted); border-radius: 6px; padding: 10px 17px; font-size: 14px; line-height: 1.5; min-height: 44px; }
.product-tab .icon { width: 16px; height: 16px; }
.product-tab:hover { background: var(--soft); color: var(--blue); }
.product-tab[aria-selected="true"] { background: var(--white); color: var(--blue); border-color: var(--line); box-shadow: 0 2px 5px #1018280b; font-weight: 600; }
.product-browser { min-width: 0; background: var(--white); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; box-shadow: 0 18px 50px #10182812; }
.browser-toolbar { min-height: 48px; display: flex; align-items: center; justify-content: space-between; padding: 10px 21px; gap: 14px; background: var(--graphite); border-bottom: 1px solid #1d242d; color: #d0d6dd; font-size: 12px; line-height: 1.5; }
.browser-dots { display: flex; gap: 5px; }
.browser-dots i { width: 7px; height: 7px; background: #5d6b7e; border-radius: 50%; }
.toolbar-brand { display: inline-flex; align-items: center; gap: 9px; min-width: 0; color: var(--white); font-size: 12px; font-weight: 600; }
.toolbar-brand img { height: 22px; width: auto; object-fit: contain; flex-shrink: 0; }
.browser-toolbar > span { display: flex; align-items: center; gap: 6px; }
.browser-toolbar .icon { width: 14px; height: 14px; }
.browser-toolbar a { display: inline-flex; align-items: center; gap: 6px; color: var(--amber); flex-shrink: 0; font-size: 12px; }
.browser-toolbar a:hover { color: var(--white); }
#product-panel { min-width: 0; }
#product-view-title { color: #d0d6dd; min-width: 0; }
.product-image-wrap { display: flex; justify-content: center; align-items: center; padding: 16px; min-width: 0; min-height: 0; background: var(--white); overflow: hidden; }
.product-image-wrap > a { display: block; width: 100%; min-width: 0; }
.product-image-wrap img, #product-image { display: block; width: 100%; max-width: 100%; min-width: 0; height: auto; max-height: 600px; aspect-ratio: auto; object-fit: contain; object-position: center; margin: 0 auto; }
#product-panel[data-screen="report"] .product-image-wrap { display: block; max-height: 680px; overflow-y: auto; overscroll-behavior: contain; }
#product-panel[data-screen="report"] .product-image-wrap img { max-height: none; }
.product-image-wrap:focus-visible, .field-report-viewport:focus-visible { outline-offset: -4px; }
.product-caption { border-top: 1px solid var(--line); display: flex; justify-content: space-between; gap: 25px; align-items: center; padding: 23px 29px; }
.product-caption > div { min-width: 0; }
.product-caption h3 { font-size: 17px; font-weight: 700; margin-bottom: 5px; letter-spacing: -.3px; }
.product-caption p { font-size: 14px; margin: 0; }
.real-screen { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.real-screen .icon { width: 15px; height: 15px; color: var(--accent); }
.real-screen .status-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; background: var(--accent); }
.product-context, #product-context { margin: 0; padding: 0 29px 22px; max-width: 900px; color: var(--muted); font-size: 14px; line-height: 1.7; }
.product-caption .product-context { padding: 10px 0 0; }
.product-note { text-align: center; color: var(--muted); font-size: 12px; margin: 22px 0 0; }
#product-error { padding: 16px; color: #b42318; font-size: 14px; }

/* Outcome-led coverage stays open, with hairlines rather than colored cards. */
.coverage-heading { max-width: 795px; }
.coverage-heading h2 { margin-bottom: 23px; }
.coverage-heading h2 span { color: var(--muted); }
.coverage-heading > p { max-width: 600px; font-size: 15px; }
.workflow-columns { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 45px; margin-top: 52px; }
.workflow-column { border-top: 1px solid var(--line); padding-top: 22px; }
.workflow-heading { display: flex; align-items: center; gap: 13px; margin-bottom: 28px; }
.workflow-heading > span { color: var(--accent); font-family: var(--mono); font-size: 11px; font-weight: 500; }
.workflow-heading h3 { font-size: 20px; font-weight: 650; letter-spacing: -.6px; }
.workflow-item { margin-bottom: 25px; }
.workflow-item h4 { font-size: 15px; font-weight: 700; margin-bottom: 7px; }
.workflow-item p { font-size: 14px; line-height: 1.8; max-width: 330px; margin: 0; }
.coverage-footer { display: flex; align-items: center; gap: 11px; border-top: 1px solid var(--line); padding-top: 24px; margin-top: 14px; }
.coverage-footer .icon { color: var(--accent); width: 17px; height: 17px; }
.coverage-footer p { margin: 0; color: var(--muted); font-size: 14px; }

/* Field capture and approval are separate, with an uncropped real report. */
.field-section { padding: 88px 0; background: var(--paper); border-top: 1px solid var(--line); }
.field-grid { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 80px; align-items: center; }
.field-copy h2 { margin-bottom: 23px; }
.field-copy > p { font-size: 15px; max-width: 470px; }
.approval-flow { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; margin: 27px 0 30px; padding: 15px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.approval-flow span { color: var(--ink-2); font-size: 12px; font-weight: 600; }
.approval-flow i { color: var(--accent); font-size: 14px; font-style: normal; }
.field-outcomes > div { padding: 0 0 22px; }
.field-outcomes h3 { font-size: 16px; font-weight: 650; margin-bottom: 6px; }
.field-outcomes p { font-size: 14px; line-height: 1.75; margin: 0; max-width: 450px; }
.field-limit { font-size: 12px; line-height: 1.7; color: var(--muted); margin: 0; max-width: 470px; }
.field-report { min-width: 0; background: var(--white); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; box-shadow: 0 12px 32px #1018280a; }
.field-report-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; padding: 14px 19px; min-height: 50px; color: var(--white); background: var(--graphite); font-size: 12px; line-height: 1.5; }
.field-report-top h3, .field-report-top strong { font-size: 14px; font-weight: 600; }
.field-report-top > span, .field-report-top .icon { color: var(--amber); font-size: 11px; }
.field-report-top .icon { width: 17px; height: 17px; }
.field-report-viewport { max-height: 620px; overflow-y: auto; overscroll-behavior: contain; padding: 16px; background: var(--white); }
.field-report-viewport > a { display: block; }
.field-report-viewport > a:hover { background: var(--soft); }
.field-report img { width: 100%; max-width: 100%; min-width: 0; height: auto; max-height: none; aspect-ratio: auto; object-fit: contain; object-position: center; margin: 0 auto; }
.field-report-note { border-top: 1px solid var(--line); padding: 12px 19px; margin: 0; background: var(--white); color: var(--muted); font-size: 12px; line-height: 1.65; }
.field-report-note a { color: var(--blue); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }

/* This payment summary is illustrative; labels remain readable. */
.payapp-section { padding: 89px 0; color: var(--white); background: var(--blue); position: relative; overflow: hidden; }
.payapp-section::before { content: ""; position: absolute; inset: 0; pointer-events: none; background-image: linear-gradient(#ffffff03 1px, transparent 1px), linear-gradient(90deg, #ffffff03 1px, transparent 1px); background-size: 48px 48px; }
.payapp-grid { display: grid; grid-template-columns: minmax(0, .95fr) minmax(0, 1.1fr); gap: 83px; align-items: center; position: relative; }
.payapp-copy .section-kicker { color: #d0d6dd; font-size: 11px; }
.payapp-copy h2 { font-size: 43px; margin-bottom: 24px; line-height: 1.24; }
.payapp-copy h2 > span { color: #d0d6dd; }
.payapp-copy > p { color: #d0d6dd; font-size: 14px; max-width: 400px; }
.check-list { list-style: none; margin: 0; padding: 0; }
.check-list li { display: flex; gap: 9px; align-items: flex-start; font-size: 14px; line-height: 1.7; padding: 7px 0; }
.check-list .icon { width: 16px; height: 16px; color: var(--accent); margin-top: 2px; }
.payapp-copy .check-list { margin: 22px 0 29px; }
.payapp-copy .check-list li { color: var(--white); font-size: 14px; }
.payapp-copy .check-list .icon { color: #d0d6dd; }
.payapp-paper { min-width: 0; background: var(--white); color: var(--ink); padding: 28px 28px 18px; border-radius: 9px; box-shadow: 0 20px 60px #0b0e1132; transform: rotate(1deg); }
.paper-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.small-label { display: block; font-size: 11px; font-weight: 700; letter-spacing: 1px; color: var(--muted); }
.paper-header h3 { font-size: 18px; letter-spacing: -.5px; margin-top: 6px; }
.paper-badge { color: var(--muted); border: 1px solid var(--line); font-size: 11px; border-radius: 5px; padding: 5px 10px; white-space: nowrap; }
.paper-meta { display: flex; justify-content: space-between; gap: 14px; padding: 20px 0 19px; margin: 18px 0 8px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.paper-meta span { font-size: 11px; color: var(--muted); }
.paper-meta b { display: block; color: var(--ink-2); font-weight: 500; margin-top: 3px; }
.pay-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.pay-table th { text-align: right; font-size: 11px; font-weight: 600; line-height: 1.6; color: var(--muted); padding: 13px 6px; border-bottom: 1px solid var(--line); }
.pay-table th:first-child { text-align: left; padding-left: 0; }
.pay-table td { padding: 12px 6px; text-align: right; white-space: nowrap; color: var(--ink-2); border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
.pay-table td:first-child { text-align: left; padding-left: 0; white-space: normal; }
.change-order td { background: var(--paper); }
.change-order span { display: inline-block; font-size: 11px; color: var(--blue); padding: 2px 4px; background: var(--soft); margin-right: 4px; border-radius: 3px; }
.paper-totals { display: flex; justify-content: space-between; align-items: flex-end; gap: 15px; padding: 25px 0 20px; }
.paper-totals > div > span { display: block; font-size: 11px; color: var(--muted); }
.paper-totals strong { display: block; font-family: var(--display); font-size: 31px; font-weight: 650; letter-spacing: -1px; margin-top: 3px; }
.paper-totals strong > span { color: var(--muted); font-size: 20px; }
.retainage { text-align: right; padding-bottom: 9px; }
.retainage b { font-size: 14px; color: var(--ink-2); font-weight: 500; }
.paper-footnote { display: flex; align-items: center; gap: 5px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 11px; color: var(--muted); flex-wrap: wrap; }
.paper-footnote .icon { width: 13px; height: 13px; }
.paper-footnote > span { margin-left: auto; font-size: 11px; }

/* Founder, compact onboarding, and the existing pricing rhythm. */
.founder-grid { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1fr); gap: 100px; align-items: center; }
.founder-image { position: relative; height: 510px; border-radius: 9px; overflow: hidden; }
.founder-image img { width: 100%; height: 100%; object-fit: cover; object-position: center 62%; }
.founder-image::after { content: ""; position: absolute; inset: 50% 0 0; background: linear-gradient(transparent, #0b0e1166); }
.founder-image > span { position: absolute; bottom: 23px; left: 24px; right: 24px; width: fit-content; max-width: calc(100% - 48px); font-size: 11px; letter-spacing: 1.4px; font-weight: 500; line-height: 1.5; padding: 7px 10px; background: #0b0e11ed; color: var(--white); z-index: 1; }
.founder-copy h2 { margin-bottom: 27px; font-size: 39px; }
.founder-copy p { font-size: 14px; line-height: 1.85; max-width: 470px; margin-bottom: 17px; }
.founder-copy .founder-lead { font-size: 17px; color: var(--ink-2); line-height: 1.7; }
.founder-signature { display: flex; align-items: center; gap: 13px; border-top: 1px solid var(--line); padding-top: 23px; margin: 27px 0 25px; }
.signature-mark { width: 43px; height: 43px; flex-shrink: 0; display: grid; place-items: center; border-radius: 50%; background: var(--soft); font-family: var(--display); font-size: 12px; font-weight: 650; color: var(--blue); }
.founder-signature strong { display: block; font-size: 14px; font-weight: 650; }
.founder-signature div > span { display: block; font-size: 12px; color: var(--muted); }
.getting-started { padding: 62px 0 64px; background: var(--paper); }
.getting-started-top { display: flex; justify-content: space-between; align-items: center; gap: 80px; }
.getting-started-top h2 { font-size: 36px; }
.getting-started-top p { max-width: 350px; margin: 0; font-size: 14px; }
.start-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 55px; margin-top: 34px; }
.start-steps article { padding-top: 20px; border-top: 1px solid var(--line); }
.start-steps article > span { font-family: var(--mono); font-size: 11px; color: var(--accent); }
.start-steps h3 { font-size: 18px; letter-spacing: -.4px; margin: 12px 0 11px; }
.start-steps p { font-size: 14px; margin-bottom: 0; }
.pricing-heading { display: flex; align-items: center; justify-content: space-between; gap: 40px; margin-bottom: 48px; }
.pricing-heading h2 { margin-bottom: 20px; }
.pricing-heading p { font-size: 14px; margin-bottom: 0; }
.billing-switch-wrap { align-self: flex-end; padding-bottom: 8px; }
.billing-switch { display: flex; gap: 3px; background: var(--paper); border-radius: 7px; padding: 5px; width: fit-content; max-width: 100%; margin-left: auto; border: 1px solid var(--line); }
.billing-option { border: 1px solid transparent; background: none; padding: 10px 17px; font-size: 12px; color: var(--muted); border-radius: 5px; }
.billing-option:hover { color: var(--blue); }
.billing-option[aria-pressed="true"] { background: var(--white); color: var(--ink); border-color: var(--line); box-shadow: 0 1px 4px #1018280a; }
.billing-option > span { display: inline-block; margin-left: 5px; font-size: 12px; padding: 3px 5px; border-radius: 3px; background: var(--soft); color: var(--blue); }
.billing-switch-wrap > p { max-width: 330px; text-align: right; font-size: 12px; margin: 12px 0 0; color: var(--muted); }
.pricing-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; }
.pricing-card { min-width: 0; position: relative; border: 1px solid var(--line); background: var(--white); border-radius: 9px; padding: 31px 30px; }
.team-card { background: var(--paper); border-color: var(--accent); }
.plan-top-label { position: absolute; top: -12px; left: 24px; max-width: calc(100% - 48px); font-size: 12px; letter-spacing: .7px; font-weight: 600; line-height: 1.5; padding: 5px 13px; background: var(--blue); color: var(--white); border-radius: 4px; }
.pricing-card.team-card { padding-top: 45px; }
.plan-header h3 { font-size: 23px; letter-spacing: -.7px; margin-bottom: 9px; }
.plan-header p { font-size: 14px; line-height: 1.7; margin-bottom: 25px; }
.price { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px; line-height: 1.2; color: var(--ink); }
.currency { font-family: var(--display); font-size: 27px; font-weight: 500; }
.plan-price { font-family: var(--display); font-size: 48px; font-weight: 650; letter-spacing: -2.2px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.price-period { color: var(--muted); font-size: 12px; margin-left: 7px; white-space: nowrap; }
.annual-detail { font-size: 12px; margin: 10px 0 24px; min-height: 20px; }
.seat-description { border-top: 1px solid var(--line); padding-top: 20px; margin-bottom: 23px; }
.seat-description strong { display: block; font-size: 13px; font-weight: 600; }
.seat-description span { display: block; color: var(--muted); font-size: 12px; margin-top: 4px; }
.pricing-card > .button { width: 100%; justify-content: space-between; min-height: 46px; font-size: 14px; gap: 10px; }
.pricing-card > .button .icon { width: 16px; height: 16px; }
.plan-includes { font-size: 12px; color: var(--muted); margin: 25px 0 9px; }
.pricing-card .check-list li { font-size: 12px; }
.pricing-card .check-list .icon { width: 14px; height: 14px; }
.all-plans { padding: 23px 27px; display: flex; gap: 30px; align-items: flex-start; border: 1px solid var(--line); border-radius: 7px; background: var(--paper); margin-top: 24px; }
.all-plans strong { font-size: 12px; white-space: nowrap; padding-top: 1px; }
.all-plans p { font-size: 12px; line-height: 1.9; margin: 0; color: var(--muted); }
.pricing-fineprint { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 50px; margin-top: 23px; }
.pricing-fineprint p { font-size: 12px; line-height: 1.9; color: var(--muted); margin: 0; }

/* Native answers and a bright, restrained close. */
.faq-section { border-top: 1px solid var(--line); padding: 85px 0 100px; }
.faq-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr); gap: 95px; }
.faq-intro h2 { font-size: 38px; margin-bottom: 23px; }
.faq-intro p { font-size: 14px; }
.faq-item { border-bottom: 1px solid var(--line); }
.faq-item:first-child { border-top: 1px solid var(--line); }
.faq-item summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 22px 0; font-size: 14px; font-weight: 600; cursor: pointer; }
.faq-item summary::-webkit-details-marker { display: none; }
.faq-item summary:hover { color: var(--blue); }
.faq-item summary .icon { width: 15px; height: 15px; color: var(--accent); transition: transform .2s; }
.faq-item[open] summary .icon { transform: rotate(45deg); }
.faq-answer { padding: 0 32px 21px 0; }
.faq-answer p { font-size: 14px; line-height: 1.9; margin: 0; }
.closing-section { background: var(--soft); padding: 60px 0; }
.closing-inner { display: flex; justify-content: space-between; align-items: center; gap: 70px; }
.closing-inner h2 { font-size: 36px; margin-bottom: 17px; }
.closing-inner .section-kicker { margin-bottom: 16px; }
.closing-inner p { font-size: 14px; margin: 0; color: var(--muted); }
.closing-actions { display: flex; flex-direction: column; align-items: center; gap: 14px; flex-shrink: 0; }
.closing-actions .button { color: var(--white); background: var(--blue); min-width: 225px; }
.closing-actions .button:hover { background: #162b47; }
.closing-actions > span { font-size: 12px; color: var(--muted); }
.site-footer { padding: 65px 0 25px; }
.footer-main { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, .85fr) minmax(0, .9fr) minmax(0, 1.15fr); gap: 30px; padding-bottom: 49px; }
.footer-brand .brand img { width: 52px; }
.footer-brand .brand > span { font-size: 19px; }
.footer-brand p { font-size: 14px; color: var(--muted); margin: 18px 0 0; }
.footer-column h3 { font-family: var(--font); font-size: 12px; font-weight: 600; margin: 5px 0 18px; }
.footer-column > a { display: block; color: var(--muted); font-size: 13px; margin-bottom: 9px; width: fit-content; max-width: 100%; overflow-wrap: anywhere; }
.footer-column > a:hover { color: var(--blue); text-decoration: underline; text-underline-offset: 4px; }
.footer-column .footer-email { color: var(--blue); display: inline-flex; gap: 6px; font-size: 12px; }
.footer-email .icon { width: 14px; height: 14px; }
.footer-column > p { font-size: 12px; margin: 0 0 23px; color: var(--muted); }
.footer-bottom { display: flex; align-items: center; justify-content: space-between; gap: 20px; border-top: 1px solid var(--line); padding-top: 23px; font-size: 12px; color: var(--muted); }
.footer-bottom > div { display: flex; flex-wrap: wrap; gap: 12px 24px; }
.footer-bottom a:hover { color: var(--blue); }

/* Responsive rules never shrink copy below the brief's readability floors. */
@media (min-width: 1500px) {
  .hero { padding: 80px 0; }
}
@media (max-width: 1199px) {
  .container { width: calc(100% - 72px); }
  .header-inner { gap: 20px; }
  .primary-nav { gap: 17px; font-size: 12px; }
  .brand > span { font-size: 18px; }
  .brand img { width: 48px; }
  .nav-actions { gap: 16px; margin-left: 4px; }
  .hero-grid { gap: 40px; }
  h1 { font-size: 66px; letter-spacing: -3.5px; }
  .hero-visual { margin-left: 0; }
  .hero-app-preview { left: -20px; }
  .hero-description { font-size: 17px; }
  .capability-inner { gap: 16px; }
  .capability-inner > p { margin-right: 0; }
  .capability-inner > div { gap: 7px; }
  .lookahead-grid, .payapp-grid, .field-grid { gap: 50px; }
  .founder-grid { gap: 60px; }
  .faq-grid { gap: 60px; }
  .pricing-card { padding: 28px 23px; }
  .plan-price { font-size: 43px; }
  .price-period { margin-left: 4px; }
}
@media (max-width: 999px) {
  .header-inner { min-height: 77px; }
  .brand img { width: 54px; }
  .brand > span { font-size: 20px; }
  .menu-toggle { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 7px; width: 44px; height: 44px; background: transparent; border: 1px solid var(--line); border-radius: 5px; }
  .menu-toggle > span { width: 19px; height: 1.5px; background: var(--ink); transition: transform .2s; }
  .menu-toggle[aria-expanded="true"] > span:first-child { transform: translateY(4.25px) rotate(45deg); }
  .menu-toggle[aria-expanded="true"] > span:last-child { transform: translateY(-4.25px) rotate(-45deg); }
  .primary-nav { display: none; position: absolute; top: 77px; left: 0; width: 100%; max-height: calc(100vh - 77px); max-height: calc(100dvh - 77px); overflow-y: auto; flex-direction: column; align-items: stretch; gap: 0; padding: 18px 36px 26px; background: var(--white); border-bottom: 1px solid var(--line); box-shadow: 0 15px 30px #10182814; }
  .primary-nav.is-open { display: flex; }
  .primary-nav > a { padding: 12px 0; font-size: 14px; border-bottom: 1px solid var(--line); }
  .nav-actions { margin: 20px 0 0; justify-content: space-between; font-size: 14px; }
  .hero { padding: 52px 0; }
  h1 { font-size: 55px; letter-spacing: -2.8px; }
  .hero-grid { gap: 32px; }
  .hero-description { font-size: 16px; }
  .hero-support { font-size: 14px; }
  .hero-actions { gap: 8px; }
  .hero-actions .button { padding: 12px 15px; gap: 11px; font-size: 14px; min-height: 46px; }
  .hero-app-preview { left: -12px; width: calc(100% - 4px); }
  .app-preview-top { padding: 11px 12px; gap: 7px; }
  .app-preview-bottom { padding: 11px 12px; }
  .photo-topline { left: 19px; max-width: calc(100% - 38px); font-size: 11px; letter-spacing: .6px; }
  .capability-inner { flex-wrap: wrap; justify-content: center; padding: 23px 0; gap: 19px 28px; }
  .capability-inner > p { width: 100%; text-align: center; }
  .capability-inner > p strong { display: inline; margin-left: 4px; }
  .section { padding: 80px 0; }
  .lookahead-grid { gap: 35px; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); }
  h2 { font-size: 33px; letter-spacing: -1.3px; }
  .lookahead-copy > p { font-size: 14px; }
  .eyebrow { font-size: 11px; letter-spacing: 1.2px; }
  .record-bar { padding: 13px 16px; }
  .record-insights { padding: 4px 16px; }
  .record-insight { gap: 11px; padding: 15px 0; }
  .record-note { padding: 12px 16px; }
  .workflow-columns { gap: 27px; }
  .workflow-heading h3 { font-size: 18px; }
  .field-section { padding: 76px 0; }
  .field-grid { gap: 35px; }
  .approval-flow { gap: 7px; }
  .field-report-viewport { padding: 10px; }
  .payapp-grid { gap: 32px; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); }
  .payapp-copy h2 { font-size: 32px; }
  .payapp-copy > p, .payapp-copy .check-list li { font-size: 14px; }
  .payapp-paper { padding: 23px 20px 16px; }
  .paper-header { flex-wrap: wrap; }
  .paper-header h3 { font-size: 16px; }
  .pay-table th, .pay-table td { padding-left: 3px; padding-right: 3px; }
  .paper-totals strong { font-size: 26px; }
  .founder-grid { gap: 40px; }
  .founder-image { height: 450px; }
  .founder-copy h2 { font-size: 31px; }
  .founder-copy p { font-size: 14px; }
  .founder-copy .founder-lead { font-size: 16px; }
  .getting-started-top { gap: 35px; }
  .getting-started-top h2 { font-size: 30px; }
  .getting-started-top p { max-width: 275px; }
  .start-steps { gap: 30px; }
  .pricing-grid { gap: 14px; }
  .pricing-card { padding: 28px 18px; }
  .pricing-heading { gap: 25px; }
  .plan-price { font-size: 35px; letter-spacing: -1.8px; }
  .currency { font-size: 22px; }
  .price-period { font-size: 12px; margin-left: 3px; }
  .plan-top-label { left: 15px; max-width: calc(100% - 30px); letter-spacing: .2px; padding: 5px 9px; }
  .billing-option { padding: 10px 12px; }
  .pricing-card > .button { font-size: 12px; padding-left: 12px; padding-right: 12px; }
  .faq-grid { gap: 40px; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); }
  .faq-intro h2 { font-size: 31px; }
  .closing-inner { gap: 35px; }
  .closing-inner h2 { font-size: 30px; }
  .footer-main { grid-template-columns: minmax(0, 1.4fr) minmax(0, .8fr) minmax(0, .9fr) minmax(0, 1.1fr); gap: 20px; }
  .footer-brand .brand { gap: 8px; }
  .footer-brand .brand img { width: 40px; }
  .footer-brand .brand > span { font-size: 16px; }
}
@media (max-width: 740px) {
  .container { width: calc(100% - 40px); }
  .section { padding: 64px 0; }
  .primary-nav { padding: 16px 20px 24px; }
  .hero { padding: 39px 0 38px; }
  .hero-grid { grid-template-columns: minmax(0, 1fr); gap: 37px; }
  .hero-copy { padding: 0; }
  .eyebrow { font-size: 11px; margin-bottom: 20px; }
  h1 { font-size: clamp(53px, 10vw, 71px); letter-spacing: -2.9px; line-height: 1.08; margin-bottom: 22px; }
  .hero-description { font-size: 17px; max-width: 450px; }
  .hero-support { font-size: 14px; max-width: 430px; margin-bottom: 23px; }
  .hero-actions .button { font-size: 14px; padding: 14px 18px; min-height: 49px; gap: 15px; }
  .hero-visual { margin-left: 0; height: 390px; }
  .hero-app-preview { width: min(450px, calc(100% - 24px)); left: 12px; bottom: 18px; }
  .photo-topline { top: 19px; left: 19px; }
  .app-preview-top { padding: 11px 13px; }
  .app-preview-bottom { padding: 11px 13px; }
  .capability-inner { gap: 18px 23px; padding: 23px 0; }
  .capability-inner > div { gap: 7px; }
  .lookahead-grid { grid-template-columns: minmax(0, 1fr); gap: 37px; }
  h2 { font-size: 34px; letter-spacing: -1.3px; }
  .lookahead-copy > p { font-size: 15px; max-width: 510px; }
  .blocker-list { margin: 28px 0 23px; }
  .record-image { padding: 8px; }
  .product-section { padding: 58px 0 45px; }
  .product-intro h2 { font-size: 32px; }
  .product-intro p { font-size: 14px; }
  .product-tabs { flex-wrap: wrap; gap: 5px; margin: 24px 0; }
  .product-tab { font-size: 12px; min-height: 44px; padding: 10px 12px; }
  .browser-toolbar { padding: 9px 12px; min-height: 46px; gap: 10px; flex-wrap: wrap; font-size: 11px; }
  .browser-toolbar > span { font-size: 11px; }
  .browser-toolbar > span .icon { display: none; }
  .browser-toolbar a { min-height: 28px; font-size: 12px; }
  .toolbar-brand { font-size: 12px; }
  .product-image-wrap { padding: 6px; min-height: 0; overflow: hidden; }
  .product-image-wrap img, #product-image { min-width: 0; width: 100%; height: auto; max-height: 600px; object-fit: contain; }
  .product-caption { flex-direction: column; align-items: flex-start; gap: 13px; padding: 19px 20px; }
  .product-caption h3 { font-size: 16px; }
  .product-caption p { font-size: 14px; }
  .real-screen { flex-shrink: 1; }
  .product-context, #product-context { padding: 0 20px 19px; font-size: 14px; }
  .product-caption .product-context { padding: 10px 0 0; }
  .coverage-heading h2 { font-size: 31px; }
  .coverage-heading > p { font-size: 14px; }
  .workflow-columns { grid-template-columns: minmax(0, 1fr); gap: 25px; margin-top: 30px; }
  .workflow-heading { margin-bottom: 22px; }
  .workflow-heading h3 { font-size: 21px; }
  .workflow-column { padding-top: 18px; }
  .workflow-item { margin-bottom: 20px; }
  .workflow-item h4 { font-size: 15px; }
  .workflow-item p { font-size: 14px; max-width: 520px; }
  .coverage-footer { align-items: flex-start; }
  .coverage-footer .icon { margin-top: 3px; }
  .field-section { padding: 62px 0; }
  .field-grid { grid-template-columns: minmax(0, 1fr); gap: 35px; }
  .field-copy > p { max-width: 510px; }
  .field-outcomes p { max-width: 520px; }
  .field-report-viewport { max-height: 560px; }
  .payapp-section { padding: 63px 0; }
  .payapp-grid { grid-template-columns: minmax(0, 1fr); gap: 38px; }
  .payapp-copy h2 { font-size: 37px; }
  .payapp-copy > p { font-size: 14px; max-width: 510px; }
  .payapp-paper { padding: 25px 19px 18px; transform: none; }
  .paper-header h3 { font-size: 17px; }
  .paper-totals strong { font-size: 31px; }
  .founder-grid { grid-template-columns: minmax(0, 1fr); gap: 36px; }
  .founder-image { height: 410px; }
  .founder-copy h2 { font-size: 33px; }
  .founder-copy p { font-size: 14px; max-width: 530px; }
  .founder-copy .founder-lead { font-size: 17px; }
  .getting-started { padding: 56px 0; }
  .getting-started-top { display: block; }
  .getting-started-top h2 { font-size: 32px; margin-bottom: 20px; }
  .getting-started-top p { font-size: 14px; max-width: 500px; }
  .start-steps { grid-template-columns: minmax(0, 1fr); gap: 25px; margin-top: 29px; }
  .start-steps h3 { font-size: 19px; margin-top: 8px; }
  .start-steps p { font-size: 14px; max-width: 520px; }
  .pricing-heading { display: block; margin-bottom: 32px; }
  .pricing-heading h2 { font-size: 34px; }
  .billing-switch-wrap { padding: 0; margin-top: 26px; }
  .billing-switch { margin-left: 0; }
  .billing-option { min-height: 44px; font-size: 12px; padding: 10px 18px; }
  .billing-switch-wrap > p { text-align: left; font-size: 12px; max-width: none; }
  .pricing-grid { grid-template-columns: minmax(0, 1fr); gap: 27px; }
  .pricing-card { padding: 28px 25px; }
  .plan-header p br { display: none; }
  .plan-header p { font-size: 14px; margin-bottom: 23px; }
  .plan-price { font-size: 48px; }
  .currency { font-size: 28px; }
  .price-period { font-size: 12px; margin-left: 8px; }
  .seat-description strong { font-size: 14px; }
  .pricing-card > .button { min-height: 49px; font-size: 14px; }
  .plan-top-label { left: 22px; max-width: calc(100% - 44px); }
  .all-plans { display: block; padding: 20px; }
  .all-plans strong { font-size: 12px; display: block; margin-bottom: 9px; }
  .pricing-fineprint { grid-template-columns: minmax(0, 1fr); gap: 15px; }
  .faq-grid { grid-template-columns: minmax(0, 1fr); gap: 30px; }
  .faq-intro h2 { font-size: 34px; }
  .faq-item summary { min-height: 60px; font-size: 14px; }
  .faq-answer { padding-right: 12px; }
  .closing-section { padding: 52px 0; }
  .closing-inner { flex-direction: column; align-items: flex-start; gap: 26px; }
  .closing-inner h2 { font-size: 31px; }
  .closing-actions { align-items: flex-start; }
  .closing-actions .button { min-width: 225px; }
  .site-footer { padding: 45px 0 25px; }
  .footer-main { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 35px 25px; padding-bottom: 32px; }
  .footer-brand { grid-column: 1 / -1; }
  .footer-brand .brand img { width: 54px; }
  .footer-brand .brand > span { font-size: 21px; }
  .footer-column h3 { font-size: 13px; }
  .footer-column > a { min-height: 32px; margin-bottom: 0; font-size: 12px; }
  .footer-column:last-child { grid-column: 1 / -1; }
  .footer-column .footer-email { font-size: 13px; }
  .footer-column > p { font-size: 12px; margin-bottom: 14px; }
  .footer-bottom { flex-direction: column; align-items: flex-start; gap: 15px; font-size: 12px; }
  .footer-bottom a { display: inline-flex; align-items: center; min-height: 32px; }
}
@media (max-width: 359px) {
  .container { width: calc(100% - 32px); }
  .brand > span { font-size: 18px; }
  h1 { font-size: 49px; }
  .hero-actions { flex-direction: column; }
  .hero-actions .button { justify-content: space-between; }
  .hero-visual { height: 345px; }
  .hero-app-preview { left: 10px; width: calc(100% - 20px); }
  .app-preview-top { flex-wrap: wrap; }
  .app-live-label { margin-left: 0; }
  .payapp-paper { padding-left: 14px; padding-right: 14px; }
  .pay-table th, .pay-table td { padding-left: 2px; padding-right: 2px; }
  .paper-totals { gap: 10px; }
  .paper-totals strong { font-size: 27px; }
  .retainage b { font-size: 12px; }
  .billing-option { padding-left: 12px; padding-right: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
  .button:hover { transform: none; }
}
\n${SITE_TOGGLES}`;

/** The inline SVG icon set the page draws from (no external requests, no script). */
export const ICONS = `<svg class="icon-definitions" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
<symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></symbol>
<symbol id="i-up-right" viewBox="0 0 24 24"><path d="M6 18 18 6M6 6h12v12"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></symbol>
<symbol id="i-calendar" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18m-12 4h3"/></symbol>
<symbol id="i-file" viewBox="0 0 24 24"><path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8m-8 4h6"/></symbol>
<symbol id="i-truck" viewBox="0 0 24 24"><path d="M3 5h11v12H3V5Zm11 5h4l3 4v3h-7"/><circle cx="6.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/></symbol>
<symbol id="i-layers" viewBox="0 0 24 24"><path d="m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5m-18 5 9 5 9-5"/></symbol>
<symbol id="i-report" viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M8 10h8m-8 4h8m-8 4h5"/></symbol>
<symbol id="i-cost" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-4 5h-4m-6 0h2"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="i-play" viewBox="0 0 24 24"><path d="m9 5 11 7-11 7V5Z"/></symbol>
</svg>`;

type Screen = {
  key: string;
  tab: string;
  icon: string;
  w: number;
  h: number;
  heading: string;
  caption: string;
  context: string;
  proof: string;
  report?: boolean;
};

const SCREENS: Screen[] = [
  {
    key: "schedule",
    tab: "Erection schedule",
    icon: "i-calendar",
    w: 1800,
    h: 793,
    heading: "Build an erection sequence you can track.",
    caption:
      "Tasks, durations, dates and dependency lines in one Gantt schedule, with baselines and critical-path controls.",
    context:
      "Import a Microsoft Project XML schedule; export to CSV. Linked RFI, drawing and delivery holds appear in the three-week look-ahead. No detected holds is not a release or safety clearance.",
    proof: "Actual app view",
  },
  {
    key: "overview",
    tab: "Sequences & job logs",
    icon: "i-file",
    w: 1800,
    h: 575,
    heading: "See sequence progress next to the open issues.",
    caption:
      "Planned and erected tonnage, sequence health, load status and open job logs together in the project overview.",
    context:
      "Use the overview to find the record that needs attention, then follow the schedule, load, log or daily-report workflow behind it. Displayed records use example project data.",
    proof: "Actual app view",
  },
  {
    key: "report",
    tab: "Daily report output",
    icon: "i-report",
    w: 1632,
    h: 2674,
    heading: "A working-day record the office can use.",
    caption:
      "A fully completed sample with crew hours, equipment, production, deliveries, safety notes and review details. Rendered from the app’s print format, not the entry screen.",
    context:
      "Record and review the field work before approval posts official hours and production. Offline drafts need a prepared vault and a cached job; reconnect and sync before online submission or approval.",
    proof: "Completed sample output",
    report: true,
  },
  {
    key: "model",
    tab: "Model workspace",
    icon: "i-layers",
    w: 1800,
    h: 808,
    heading: "Review the structure and the pieces behind it.",
    caption:
      "Review an imported IFC or GLB model in the browser, with piece information and viewing controls. Included on Team and Enterprise.",
    context:
      "Files up to 150 MB. Supported IFC assemblies can be captured to draft production reports; GLB is a visual reference only. Verify weights and estimates before lift planning. Capture is not approval.",
    proof: "Actual app view",
  },
];

export function landingPage(options: LandingOptions) {
  const { trialDays, contactEmail } = options;
  const { selfServe } = accessWording(options);
  const team = DEFAULT_PLANS.team;
  const enterprise = DEFAULT_PLANS.enterprise;
  const trial = DEFAULT_PLANS.trial;

  // The main call to action follows whether a visitor can start a trial themselves.
  const askLabel = selfServe
    ? `Start a ${trialDays}-day trial`
    : "Ask for access";
  const ask = (cls: string, subject = "SteelBuild Pro access") => {
    const href = selfServe
      ? "/signup"
      : `mailto:${e(contactEmail)}?subject=${encodeURIComponent(subject)}`;
    return `<a class="button ${cls}" href="${href}">${askLabel} <svg class="icon"><use href="#i-up-right"/></svg></a>`;
  };
  // Shown only for an invitation-gated server: people with a code create their workspace.
  const accessNote =
    options.signupOpen && options.needsCode
      ? `<p class="access-note">Already have an access code? <a href="/signup">Create your workspace <span aria-hidden="true">↗</span></a></p>`
      : "";

  const money = (n: number) => `$${n.toLocaleString("en-US")}`;
  const perMonth = (m: number) => ((m * 10) / 12).toFixed(2);
  const plans = [
    {
      key: "pro",
      name: "Pro",
      who: "One project manager<br/>running their own jobs.",
      period: "/ month",
      seats: "1 office seat",
      detailSeats: 1,
      featured: false,
      topLabel: "",
      includes: "Core erection workflow, plus:",
      items: [
        "Job cost & financials",
        "SOV & pay applications",
        "Read-only job-data assistant",
      ],
      cta: "button-outline",
    },
    {
      key: "team",
      name: "Team",
      who: "The office, yard and field<br/>working from the same jobs.",
      period: "/ seat / month",
      seats: `From ${team.minSeats ?? 3} office seats`,
      detailSeats: team.minSeats ?? 3,
      featured: true,
      topLabel: "FOR A COORDINATED OFFICE TEAM",
      includes: "Core erection workflow, plus:",
      items: [
        "Financials, SOV & pay apps",
        "IFC / GLB model workspace",
        "Read-only job-data assistant",
      ],
      cta: "button-primary",
    },
    {
      key: "enterprise",
      name: "Enterprise",
      who: "Larger contractors<br/>connecting their systems.",
      period: "/ seat / month",
      seats: `From ${enterprise.minSeats ?? 10} office seats`,
      detailSeats: enterprise.minSeats ?? 10,
      featured: false,
      topLabel: "",
      includes: "Everything in Team, plus:",
      items: ["API access", "Outbound webhooks", "Integrations"],
      cta: "button-outline",
    },
  ] as const;

  const pricingCards = plans
    .map(p => {
      const m = LIST_PRICES[p.key as "pro" | "team" | "enterprise"].month;
      const year = LIST_PRICES[p.key as "pro" | "team" | "enterprise"].year;
      const perSeat = p.detailSeats > 1;
      const annual = perSeat
        ? `${money(year)} per seat, billed yearly`
        : `${money(year)} billed yearly`;
      return `<article class="pricing-card${p.featured ? " team-card" : ""}">
${p.topLabel ? `<div class="plan-top-label">${p.topLabel}</div>` : ""}
<div class="plan-header"><h3>${p.name}</h3><p>${p.who}</p></div>
<div class="price"><span class="currency">$</span><span class="plan-price"><span class="mo">${m}</span><span class="yr">${perMonth(m)}</span></span><span class="price-period">${p.period}</span></div>
<p class="annual-detail"><span class="mo">Billed monthly</span><span class="yr">${annual}</span></p>
<div class="seat-description"><strong>${e(p.seats)}</strong><span>${FIELD_SEATS_PER_SEAT} field sign-ins included${perSeat ? " per seat" : ""}</span></div>
${ask(p.cta, `SteelBuild Pro access - ${p.name}`)}
<div class="plan-includes">${p.includes}</div>
<ul class="check-list">${p.items.map(i => `<li><svg class="icon"><use href="#i-check"/></svg> ${i}</li>`).join("")}</ul>
</article>`;
    })
    .join("\n");

  const tabButtons = SCREENS.map(
    s =>
      `<label class="product-tab" for="screen-${s.key}"><svg class="icon"><use href="#${s.icon}"/></svg> ${s.tab}</label>`
  ).join("");
  const screenRadios = SCREENS.map(
    (s, i) =>
      `<input class="screen-radio" type="radio" name="screen" id="screen-${s.key}"${i === 0 ? " checked" : ""}>`
  ).join("");
  const screenPanels = SCREENS.map(
    s => `<div class="product-browser panel-${s.key}">
<div class="browser-toolbar"><div class="toolbar-brand"><img src="/site/badge.webp" alt="SteelBuild Pro" width="480" height="317"><span>SteelBuild Pro</span></div><span>${e(s.tab)}</span><a href="/site/screens/${s.key}.webp" target="_blank" rel="noopener">Open full size <svg class="icon"><use href="#i-up-right"/></svg></a></div>
<div class="product-image-wrap${s.report ? " is-report" : ""}"><a href="/site/screens/${s.key}.webp" target="_blank" rel="noopener"><img src="/site/screens/${s.key}.webp" alt="${e(s.caption)}" width="${s.w}" height="${s.h}" loading="lazy"></a></div>
<div class="product-caption"><div><h3>${e(s.heading)}</h3><p>${e(s.caption)}</p></div><span class="real-screen"><span class="status-dot green"></span>${e(s.proof)}</span></div>
<p class="product-context">${e(s.context)}</p>
</div>`
  ).join("\n");

  const faqs = [
    {
      q: "What steel workflows does it cover?",
      a: "Erection sequences, readiness, loads, lift plans, daily field records, labor and job cost. Drawing releases and delivery dates connect to the schedule, while approved field records feed progress and cost reporting.",
    },
    {
      q: "Can I bring in the schedule I already have?",
      a: "Yes, through Microsoft Project XML import. Tasks, outline, durations, dependencies, milestones and percent complete can come across; dates are recalculated on the job’s calendar. Resources, imported calendars, actual dates, baselines, costs and notes do not. CSV is available for schedule export, not import. Review the imported sequence before you run the work from it.",
    },
    {
      q: "What exactly works without a signal?",
      a: "The dedicated offline field workspace lets you save daily-report drafts and photos after setting up its encrypted vault and caching the job online. To edit an existing report, cache that report too. Drafts can include crew and equipment hours, work and safety or delay notes, and manual sequence production. Reconnect, sign in, unlock the vault and sync with the workspace open. Submission, approval and billing stay online; this is not a fully offline copy of the app or a fully offline 3D viewer.",
    },
    {
      q: "Does marking a piece erected update production or billing?",
      a: "Not by itself. Model milestones are observations. Capture supported pieces into a draft daily report, review it, then submit and approve it. Only approved report contributions become official production. Reopening a report reverses its posting for correction. Pay applications stay a separate reviewed billing workflow; field approval does not invoice a customer.",
    },
    {
      q: "What can we do with an IFC or GLB model?",
      a: "Team and Enterprise include the model workspace for IFC or GLB files up to 150 MB. Review the structure in the browser. Supported IFC shipping assemblies can be captured to draft production reports; GLB meshes are visual references, not production identities. Model weights and estimates still need verification before lift planning, and the operator uses the crane’s own chart.",
    },
    {
      q: "What does the assistant actually do?",
      a: "The assistant chat looks up job data within your permissions, reads supported drawing and document text, and drafts letters or reports for you to review. It cannot change job records, submit reports or send notices. Availability and usage follow the plan, account permissions and service setup; it is not engineering or contractual approval.",
    },
    {
      q: "How do access, the trial and team invitations work?",
      a: `Ask for an access code, then create your workspace for a ${trialDays}-day trial with every module, ${trial.seats} office seats and ${FIELD_SEATS_PER_SEAT} field sign-ins total. No card to start. The administrator invites the team from inside the workspace. Choose a paid plan to keep editing after the trial; otherwise the workspace becomes read-only so your team can still read and export existing records.`,
    },
    {
      q: "Do we need to move every project over at once?",
      a: `No. Start with one job and a clear ownership rule for schedules, field records and approvals. Office seats are per person, not per project. Add the next job when the team is comfortable, within your plan’s office-seat and field-sign-in limits.`,
    },
  ];
  const faqList = faqs
    .map(
      (f, i) =>
        `<details class="faq-item"${i === 0 ? " open" : ""}><summary>${e(f.q)}<svg class="icon"><use href="#i-plus"/></svg></summary><div class="faq-answer"><p>${e(f.a)}</p></div></details>`
    )
    .join("\n");

  const site = options.canonicalOrigin ?? options.origin ?? "";
  const seo = site
    ? `<link rel="canonical" href="${e(site)}/">
<meta property="og:url" content="${e(site)}/">
<script type="application/ld+json">${structuredData({
        origin: site,
        description: HOME_DESCRIPTION,
        contactEmail,
        faqs: faqs.map(f => ({ question: f.q, answer: f.a })),
        proMonthlyPrice: LIST_PRICES.pro.month,
        accessByRequest: !options.signupOpen || options.needsCode,
      })}</script>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${HOME_TITLE}</title>
<meta name="description" content="${HOME_DESCRIPTION}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#1f3a5f">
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
${seo}
<link rel="icon" href="/site/icon.png">
<link rel="preload" href="/site/fonts/inter-latin-600.woff2" as="font" type="font/woff2" crossorigin>
<style>${SITE_CSS}</style>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
${ICONS}
<header class="site-header" id="site-header"><div class="container header-inner">
<input class="nav-cb" type="checkbox" id="nav-toggle" aria-label="Open the navigation menu">
<a class="brand" href="/" aria-label="SteelBuild Pro home"><img src="/site/badge.webp" alt="SteelBuild Pro steel diamond badge" width="480" height="317"><span>SteelBuild<span class="brand-pro"> Pro</span></span></a>
<label class="menu-toggle" for="nav-toggle" aria-hidden="true"><span></span><span></span></label>
<nav id="primary-nav" class="primary-nav" aria-label="Main navigation">
<a href="#lookahead">Look-ahead</a><a href="#covers">What it covers</a><a href="#payapp">Pay applications</a><a href="#pricing">Pricing</a><a href="#questions">Questions</a>
<div class="nav-actions"><a href="/signin" class="sign-in">Sign in</a>${ask("button-small button-primary")}</div>
</nav></div></header>

<main id="main" tabindex="-1">
<section class="hero" aria-labelledby="hero-title"><div class="container hero-grid">
<div class="hero-copy">
<div class="eyebrow"><span class="eyebrow-line"></span> PROJECT MANAGEMENT FOR STEEL ERECTORS</div>
<h1 id="hero-title">Steel erection.<br>From schedule<br><span>to pay app.</span></h1>
<p class="hero-description">Plan the work. Capture the day.<br class="desktop-break"> Keep the job’s numbers connected.</p>
<p class="hero-support">Your erection schedule, drawings, deliveries, daily reports and financials on one job record. Built for the people putting steel in the air.</p>
<div class="hero-actions">${ask("button-primary")}<a class="button button-light" href="#product"><svg class="icon play-icon"><use href="#i-play"/></svg> Explore the actual app</a></div>
<div class="trial-note"><svg class="icon"><use href="#i-check"/></svg> ${trialDays} days. Every module. No credit card.</div>
${accessNote}
</div>
<div class="hero-visual">
<img class="hero-photo" src="/site/steel-frame.jpg" alt="Structural steel framing being erected with cranes under an open sky" width="2000" height="1333" fetchpriority="high">
<div class="photo-topline"><span class="photo-line"></span> BUILT FOR THE WAY STEEL GOES UP.</div>
<a class="hero-app-preview" href="#product" aria-label="Explore the actual SteelBuild Pro erection schedule">
<div class="app-preview-top"><svg class="icon"><use href="#i-calendar"/></svg><span>Erection schedule</span><span class="app-live-label">Actual app</span></div>
<img src="/site/screens/schedule.webp" alt="Actual app Gantt schedule showing erection tasks, dates and dependency lines" width="1800" height="793">
<div class="app-preview-bottom"><span>The sequence. The dates. The dependencies.</span><svg class="icon"><use href="#i-up-right"/></svg></div>
</a>
</div>
</div></section>

<section class="capability-strip" aria-label="Connected erection workflows"><div class="container capability-inner">
<p>Erection only. <strong>Built around your job.</strong></p>
<div><svg class="icon"><use href="#i-calendar"/></svg> Plan the work</div>
<div><svg class="icon"><use href="#i-truck"/></svg> Coordinate the handoffs</div>
<div><svg class="icon"><use href="#i-report"/></svg> Record the field</div>
<div><svg class="icon"><use href="#i-cost"/></svg> Control the cost</div>
</div></section>

<section class="section lookahead-section" id="lookahead" aria-labelledby="lookahead-title"><div class="container lookahead-grid">
<div class="lookahead-copy">
<div class="eyebrow"><span class="eyebrow-line"></span> A SCHEDULE THE FIELD CAN ACT ON</div>
<h2 id="lookahead-title">See the next three weeks.<br>And what’s in the way.</h2>
<p>The three-week look-ahead connects scheduled work to linked RFIs, drawing releases and delivery risk. A hold stays with the sequence it affects, instead of getting lost in another log.</p>
<div class="blocker-list">
<div><span class="blocker-icon"><svg class="icon"><use href="#i-file"/></svg></span><div><h3>Unanswered RFIs</h3><p>See the open question and the work it is tied to.</p></div></div>
<div><span class="blocker-icon"><svg class="icon"><use href="#i-layers"/></svg></span><div><h3>Drawings that aren’t released</h3><p>Keep review status and revisions next to the affected sequence.</p></div></div>
<div><span class="blocker-icon"><svg class="icon"><use href="#i-truck"/></svg></span><div><h3>Loads that miss the need date</h3><p>Compare promised and need-on-site dates, including short or damaged receipts.</p></div></div>
</div>
<a class="text-link" href="#product">See the schedule and job views <svg class="icon"><use href="#i-arrow"/></svg></a>
</div>
<div class="project-record">
<div class="record-bar"><svg class="icon"><use href="#i-layers"/></svg><span>Your job, in view</span><span class="app-live-label">Actual app view</span></div>
<a class="record-image" href="/site/screens/overview.webp" target="_blank" rel="noopener" aria-label="Open the actual erection sequence and job log overview full size"><img src="/site/screens/overview.webp" alt="Actual app overview: erection sequences with planned and erected tonnage, health, loads and open job logs" width="1800" height="575" loading="lazy"></a>
<div class="record-insights">
<div class="record-insight"><span>01</span><div><h3>Sequence-level progress</h3><p>Planned and erected tonnage, dates and sequence health.</p></div></div>
<div class="record-insight"><span>02</span><div><h3>Delivery status where it matters</h3><p>Load information alongside the sequence it supports.</p></div></div>
<div class="record-insight"><span>03</span><div><h3>Issues that still need attention</h3><p>Open delivery issues, change orders and other job logs.</p></div></div>
</div>
<p class="record-note">Actual project overview with example data. Open the image to inspect it.</p>
</div>
</div></section>

<section class="section product-section" id="product" aria-labelledby="product-title"><div class="container">
<div class="product-intro"><span class="section-kicker">THE ACTUAL PRODUCT.</span><h2 id="product-title">See the work. Not a mock dashboard.</h2><p>Real app views and report output, using example project data.</p></div>
${screenRadios}
<div class="product-tabs">${tabButtons}</div>
<div class="product-panels">${screenPanels}</div>
<p class="product-note">Actual SteelBuild Pro views and generated report output. Example project data.</p>
</div></section>

<section class="section coverage-section" id="covers" aria-labelledby="coverage-title"><div class="container">
<div class="coverage-heading"><h2 id="coverage-title">Three connected jobs.<br><span>One erection operation.</span></h2><p>For the project manager planning the work, the foreman recording it, and the office keeping the numbers straight.</p></div>
<div class="workflow-columns">
<article class="workflow-column"><div class="workflow-heading"><span>01</span><h3>Plan & coordinate.</h3></div><div class="workflow-item"><h4>Sequence the erection</h4><p>Build a Gantt schedule with dependencies, calendars and baselines. Track drawing, material, fabrication and site-readiness gates.</p></div><div class="workflow-item"><h4>Keep the handoffs together</h4><p>Drawing revisions, RFIs, submittals, release status and loads stay connected to the work they affect.</p></div><div class="workflow-item"><h4>Plan crew and equipment</h4><p>Compare daily manpower demand with availability across jobs. Coordinate equipment and prepare reviewed lift plans.</p></div></article>
<article class="workflow-column"><div class="workflow-heading"><span>02</span><h3>Capture & approve.</h3></div><div class="workflow-item"><h4>Record the working day</h4><p>Crew regular and overtime hours, equipment operating and standby time, completed work, production, notes and photos.</p></div><div class="workflow-item"><h4>Make progress traceable</h4><p>Capture supported pieces to a draft daily report. Review, submit and approve before the quantities become official production.</p></div><div class="workflow-item"><h4>Give the field a usable path</h4><p>Use the prepared offline workspace for saved reports and photos. Reconnect to sync drafts and complete online review.</p></div></article>
<article class="workflow-column"><div class="workflow-heading"><span>03</span><h3>Cost & bill.</h3></div><div class="workflow-item"><h4>Carry approved data forward</h4><p>Approved report hours, equipment time and production feed the job’s cost and progress records. Keep the posting history behind the numbers.</p></div><div class="workflow-item"><h4>See labor and job cost</h4><p>Review crew hours, cost rates, expenses and job financial summaries. Export payroll verification and job reports.</p></div><div class="workflow-item"><h4>Prepare cumulative pay apps</h4><p>Work from the schedule of values, contract changes, completed work and stored material, with prior billing and retainage carried through.</p></div></article>
</div>
<div class="coverage-footer"><svg class="icon"><use href="#i-check"/></svg><p>Keep drawing releases and delivery dates connected to the erection work they support.</p></div>
</div></section>

<section class="section field-section" id="field" aria-labelledby="field-title"><div class="container field-grid">
<div class="field-copy">
<span class="section-kicker">FROM FIELD RECORD TO TRUSTED JOB DATA.</span>
<h2 id="field-title">The daily report<br>does more than file the day.</h2>
<p>Capture the crew, equipment, work performed and production against the job. The review and approval step is what turns those field records into official hours and progress.</p>
<div class="approval-flow" aria-label="Daily report workflow"><span>Capture</span><i aria-hidden="true">→</i><span>Review</span><i aria-hidden="true">→</i><span>Approve</span><i aria-hidden="true">→</i><span>Post</span></div>
<div class="field-outcomes"><div><h3>Less re-entry between field and office</h3><p>Approved crew and equipment hours feed job cost; approved production feeds sequence progress. Corrections follow the report workflow.</p></div><div><h3>A record you can actually use</h3><p>Keep work, safety and delay notes with the crew, equipment and photos. Produce a readable report for the project file.</p></div></div>
<p class="field-limit"><strong>No signal?</strong> Set up the offline vault and cache the job, and an existing report if you’ll edit it, before disconnecting. Save locally, then reconnect and sync with the workspace open. Submission and approval stay online.</p>
</div>
<div class="field-report">
<div class="field-report-top"><svg class="icon"><use href="#i-report"/></svg><span>Daily field report</span><span class="app-live-label">Completed sample</span></div>
<div class="field-report-viewport" tabindex="0" role="region" aria-label="Completed sample daily report. Scroll to read all sections.">
<a href="/site/screens/report.webp" target="_blank" rel="noopener" aria-label="Open the completed sample daily field report full size"><img src="/site/screens/report.webp" alt="Completed sample daily report in the app print format, with weather, site, assigned crew, hours, equipment, work, production, deliveries, safety, delays and illustrative sign-offs" width="1632" height="2674" loading="lazy"></a>
</div>
<p class="field-report-note">Fully completed sample in the app’s print format. Scroll to read, or <a href="/site/screens/report.webp" target="_blank" rel="noopener">open full size <span aria-hidden="true">↗</span></a>.</p>
</div>
</div></section>

<section class="payapp-section" id="payapp" aria-labelledby="payapp-title"><div class="container payapp-grid">
<div class="payapp-copy"><span class="section-kicker">FROM JOB RECORDS TO THE MONTHLY APPLICATION.</span><h2 id="payapp-title">A clean SOV.<br>A cumulative pay app.<br><span>Less rebuilding.</span></h2><p>Enter this period’s completed work and stored material. Previous applications carry forward. The G702/G703-layout continuation and cover-sheet totals follow.</p><ul class="check-list"><li><svg class="icon"><use href="#i-check"/></svg> Change orders in their own SOV section</li><li><svg class="icon"><use href="#i-check"/></svg> Separate retainage for work and stored material</li><li><svg class="icon"><use href="#i-check"/></svg> Prior billing carried into the next application</li></ul><p>Field approval doesn’t automatically bill the owner. Your team still reviews and prepares the pay application.</p>${ask("button-white")}</div>
<div class="payapp-paper"><div class="paper-header"><div><span class="small-label">PAY APPLICATION · EXAMPLE SUMMARY</span><h3>Work done. Accounted for.</h3></div><span class="paper-badge">No. 03</span></div><div class="paper-meta"><span>Warehouse B <b>Example job</b></span><span>Period ending <b>November 30</b></span></div><div class="pay-table-wrap"><table class="pay-table"><thead><tr><th>DESCRIPTION OF WORK</th><th>VALUE</th><th>COMPLETED<br>& STORED</th></tr></thead><tbody><tr><td>Mobilization</td><td>$18,500</td><td>$18,500</td></tr><tr><td>Columns & Level 2 framing</td><td>$142,000</td><td>$127,800</td></tr><tr><td>Roof framing</td><td>$96,000</td><td>$19,200</td></tr><tr><td>Metal deck</td><td>$64,000</td><td>$22,400</td></tr><tr><td>Stairs & rails</td><td>$38,500</td><td>—</td></tr><tr class="change-order"><td><span>CO 01</span> Added moment connections</td><td>$12,400</td><td>$6,200</td></tr></tbody></table></div><div class="paper-totals"><div><span>Total completed & stored</span><strong>$194,100<span>.00</span></strong></div><div class="retainage"><span>Retainage</span><b>$9,705.00</b></div></div><div class="paper-footnote"><svg class="icon"><use href="#i-file"/></svg> G702 / G703 layout <span>Illustrative summary, not an app screenshot</span></div></div>
</div></section>

<section class="section founder-section" id="story" aria-labelledby="founder-title"><div class="container founder-grid">
<div class="founder-image"><img src="/site/ironwork.jpg" alt="A steel construction crew working on a structural frame beside a crane" width="1400" height="2099" loading="lazy"><span>FOR THE PEOPLE BEHIND THE STEEL.</span></div>
<div class="founder-copy">
<span class="section-kicker">WHY I BUILT STEELBUILD PRO.</span>
<h2 id="founder-title">Built around the realities<br>of steel erection.</h2>
<p class="founder-lead">I wanted an efficient way to track a steel project’s full lifecycle, in a way that made sense to the people doing the work.</p>
<p>I’m a former ironworker and a steel construction project manager. I was tired of apps that didn’t serve the ironworking community. Paying thousands of dollars for software, then having to modify it just to make it fit a steel job, never made sense to me.</p>
<p>That’s why I built SteelBuild Pro: to connect the erection schedule, drawings, deliveries, field reports, job costs and pay applications. From planning through field work and billing, the goal is to follow the job, not keep rebuilding the tools used to track it.</p>
<div class="founder-signature"><span class="signature-mark">NL</span><div><strong>Nick Lortz</strong><span>Founder · Steel construction project manager</span></div></div>
<a class="text-link" href="mailto:${e(contactEmail)}?subject=${encodeURIComponent("SteelBuild Pro question")}">Talk with Nick about your projects <svg class="icon"><use href="#i-arrow"/></svg></a>
</div>
</div></section>

<section class="section getting-started" aria-labelledby="getting-started-title"><div class="container"><div class="getting-started-top"><h2 id="getting-started-title">Start with one erection job.</h2><p>Bring in what you have. Agree on who updates it. Then put it to work.</p></div><div class="start-steps"><article><span>01</span><h3>Ask for access.</h3><p>Get an access code and a ${trialDays}-day trial with every module and ${trial.seats} office seats. No credit card.</p></article><article><span>02</span><h3>Set up the job record.</h3><p>Import the schedule, organize the drawing register and connect loads to their need dates.</p></article><article><span>03</span><h3>Run the week.</h3><p>Review the look-ahead. Capture the field work. Approve the records before they post.</p></article></div></div></section>

<section class="section pricing-section" id="pricing" aria-labelledby="pricing-title"><div class="container">
<input class="bill-radio" type="radio" name="bill" id="bill-monthly" checked><input class="bill-radio" type="radio" name="bill" id="bill-yearly">
<div class="pricing-heading"><div><span class="section-kicker">STRAIGHTFORWARD PRICING.</span><h2 id="pricing-title">Office seats paid.<br>Field sign-ins included.</h2><p>The core erection workflow is on every plan.<br>Try every module for ${trialDays} days with ${trial.seats} office seats. No card.</p></div><div class="billing-switch-wrap"><div class="billing-switch" role="group" aria-label="Billing frequency"><label class="billing-option" for="bill-monthly">Monthly</label><label class="billing-option" for="bill-yearly">Yearly <span>2 months free</span></label></div><p id="billing-note"><span class="mo">Yearly billing is the price of 10 months. All prices in USD.</span><span class="yr">Monthly equivalents are the annual total divided by 12. All prices in USD.</span></p></div></div>
<div class="pricing-grid">${pricingCards}</div>
<div class="all-plans"><strong>Included on every plan</strong><p>Schedule & look-ahead · Sequences & tasks · Drawings · Deliveries · Lift planning · Daily reports · RFI & submittal logs · Timesheets · Crew & manpower · Expenses · Reports</p></div>
<div class="pricing-fineprint"><p>An office seat is a person who manages the schedule, approves records or sees job cost. Field sign-ins are for foremen and crew submitting daily reports, deliveries, progress and their own hours, not approving records or accessing financials. Paid plans include up to ${FIELD_SEATS_PER_SEAT} field sign-ins per office seat; the trial includes ${FIELD_SEATS_PER_SEAT} total.</p><p>Prices are in US dollars, before any applicable taxes. Annual billing costs ten monthly payments. Change plans or seats, or cancel at the end of a period, from your workspace billing page. Assistant use follows the plan’s allowance and the user’s permissions.</p></div>
</div></section>

<section class="section faq-section" id="questions" aria-labelledby="faq-title"><div class="container faq-grid"><div class="faq-intro"><span class="section-kicker">BEFORE YOU GET STARTED.</span><h2 id="faq-title">Good questions.<br>Straight answers.</h2><p>Want to know how it fits your jobs?<br>A person reads every message.</p><a class="text-link" href="mailto:${e(contactEmail)}?subject=${encodeURIComponent("SteelBuild Pro question")}">Talk to Nick <svg class="icon"><use href="#i-up-right"/></svg></a></div><div class="faq-list">${faqList}</div></div></section>

<section class="closing-section" aria-labelledby="closing-title"><div class="container closing-inner"><div><span class="section-kicker">PUT IT TO WORK ON A REAL JOB.</span><h2 id="closing-title">One erection job.<br>A clearer way to run it.</h2><p>Start with the schedule, the handoffs and the next daily report.</p></div><div class="closing-actions">${ask("button-white")}<span>${trialDays}-day trial · ${trial.seats} office seats · No credit card</span></div></div></section>
</main>

<footer class="site-footer"><div class="container"><div class="footer-main"><div class="footer-brand"><a class="brand" href="/" aria-label="SteelBuild Pro home"><img src="/site/badge.webp" alt="SteelBuild Pro steel diamond badge" width="480" height="317"><span>SteelBuild<span class="brand-pro"> Pro</span></span></a><p>Built for the way steel goes up.<br>One connected project record.</p></div><div class="footer-column"><h3>Product</h3><a href="#lookahead">Look-ahead</a><a href="#covers">What it covers</a><a href="#field">Field records</a><a href="#payapp">Pay applications</a><a href="#pricing">Pricing</a></div><div class="footer-column"><h3>Resources</h3>${FEATURE_LINKS.map(l => `<a href="${l.href}">${l.label}</a>`).join("")}<a href="#questions">Questions</a></div><div class="footer-column"><h3>Let’s talk.</h3><a class="footer-email" href="mailto:${e(contactEmail)}">${e(contactEmail)} <svg class="icon"><use href="#i-up-right"/></svg></a><p>Your workflow. A real conversation.</p><a href="/signin">Sign in to your workspace</a></div></div><div class="footer-bottom"><span>© ${new Date().getFullYear()} SteelBuild Pro. All rights reserved.</span><div><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/dpa">Data processing</a></div><span>Built from the field.</span></div></div></footer>
</body>
</html>`;
}
