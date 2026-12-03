import { FEATURE_LINKS } from "./featureLinks";
import { structuredData } from "./seo";
import {
  DEFAULT_PLANS,
  FIELD_SEATS_PER_SEAT,
  MODULE_LABELS,
  type PlanKey,
} from "../../shared/plans";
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

const DESCRIPTION =
  "Schedule, drawings, deliveries, lift plans, daily reports and pay applications on one job record. The look-ahead flags the open RFI, unreleased drawing or late load before it costs a crane day.";

/** Fonts and images from this origin only; still no script, no frames, no outside requests. */
export const landingPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

// ---------------------------------------------------------------------------------------------
// The erection plan in the hero. Drawn from a small grid description so the linework stays true:
// columns on every grid intersection, girders on the numbered lines, beams on the lettered lines
// and two infill beams per bay. Each bay between lettered lines is one erection sequence.
// ---------------------------------------------------------------------------------------------
const GX = [96, 236, 376, 516, 656]; // grid lines A to E
const GY = [150, 264, 378, 492]; // grid lines 1 to 4
const LETTERS = ["A", "B", "C", "D", "E"];

type Member = { d: string; seq: number; order?: number };

function members(): Member[] {
  const out: Member[] = [];
  const gap = 9;
  // girders along the numbered lines, one per bay
  for (let j = 0; j < GY.length; j++)
    for (let i = 0; i < GX.length - 1; i++)
      out.push({
        d: `M${GX[i] + gap} ${GY[j]}H${GX[i + 1] - gap}`,
        seq: i + 1,
      });
  // beams along the lettered lines; line A goes up with the first bay, the rest with the bay to their left
  for (let i = 0; i < GX.length; i++)
    for (let j = 0; j < GY.length - 1; j++)
      out.push({
        d: `M${GX[i]} ${GY[j] + gap}V${GY[j + 1] - gap}`,
        seq: Math.max(1, i),
      });
  // two infill beams in every bay, framing into the girders
  for (let i = 0; i < GX.length - 1; i++)
    for (let j = 0; j < GY.length - 1; j++)
      for (const t of [1 / 3, 2 / 3]) {
        const x = Math.round(GX[i] + (GX[i + 1] - GX[i]) * t);
        out.push({ d: `M${x} ${GY[j] + 3}V${GY[j + 1] - 3}`, seq: i + 1 });
      }
  return out;
}

/** A wide-flange column in plan: two flanges and a web. */
const column = (x: number, y: number) =>
  `M${x - 6} ${y - 6}H${x + 6}M${x - 6} ${y + 6}H${x + 6}M${x} ${y - 6}V${y + 6}`;

/** A revision cloud: scallops around a centre. */
function cloud(cx: number, cy: number, rx: number, ry: number, bumps = 11) {
  const point = (k: number) => {
    const a = (k / bumps) * Math.PI * 2 - Math.PI / 2;
    return `${(cx + rx * Math.cos(a)).toFixed(1)} ${(cy + ry * Math.sin(a)).toFixed(1)}`;
  };
  const r = ((Math.PI * (rx + ry)) / bumps) * 0.62;
  let d = `M${point(0)}`;
  for (let k = 1; k <= bumps; k++)
    d += `A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${point(k)}`;
  return `${d}Z`;
}

function erectionPlan() {
  const all = members();
  // Sequence 2 is the one going up: its pieces are set one after another when the page opens.
  // The last bay of infill is still on the ground.
  let order = 0;
  const seq2 = all.filter(m => m.seq === 2);
  const waiting = new Set(seq2.slice(-2));
  for (const m of seq2) if (!waiting.has(m)) m.order = order++;

  const line = (m: Member) => {
    if (m.seq === 1) return `<path class="m done" d="${m.d}"/>`;
    if (m.seq === 2)
      return m.order == null
        ? `<path class="m yard" d="${m.d}"/>`
        : `<path class="m set" style="--i:${m.order}" d="${m.d}"/>`;
    if (m.seq === 3) return `<path class="m site" d="${m.d}"/>`;
    return `<path class="m out" d="${m.d}"/>`;
  };

  const columns = GX.flatMap((x, i) =>
    GY.map(
      y =>
        `<path class="col ${i <= 1 ? "done" : i === 2 ? "done" : i === 3 ? "site" : "out"}" d="${column(x, y)}"/>`
    )
  ).join("");

  const top = GY[0];
  const bottom = GY[GY.length - 1];
  const zones = [0, 1, 2, 3]
    .map(
      i =>
        `<rect class="zone z${i + 1}" x="${GX[i]}" y="${top}" width="${GX[i + 1] - GX[i]}" height="${bottom - top}"/>`
    )
    .join("");
  const zoneLabels = [
    "Seq 1  complete",
    "Seq 2  going up",
    "Seq 3  steel on site",
    "Seq 4  held",
  ]
    .map(
      (label, i) =>
        `<text class="zl s${i + 1}" x="${(GX[i] + GX[i + 1]) / 2}" y="${bottom + 30}" text-anchor="middle">${label}</text>`
    )
    .join("");

  const bubbles =
    GX.map(
      (x, i) =>
        `<path class="grid" d="M${x} 78V${bottom + 12}"/><circle class="bub" cx="${x}" cy="62" r="16"/><text class="bt" x="${x}" y="68" text-anchor="middle">${LETTERS[i]}</text>`
    ).join("") +
    GY.map(
      (y, j) =>
        `<path class="grid" d="M52 ${y}H${GX[4] + 14}"/><circle class="bub" cx="36" cy="${y}" r="16"/><text class="bt" x="36" y="${y + 6}" text-anchor="middle">${j + 1}</text>`
    ).join("");

  const dims = GX.slice(0, -1)
    .map((x, i) => {
      const x2 = GX[i + 1];
      return `<path class="dim" d="M${x} 104H${x2}M${x - 5} 109l10 -10M${x2 - 5} 109l10 -10"/><text class="dt" x="${(x + x2) / 2}" y="98" text-anchor="middle">30'-0"</text>`;
    })
    .join("");

  const marks = [
    [GX[0], GY[0], "B101"],
    [GX[1], GY[0], "B102"],
    [GX[1], GY[2], "B118"],
    [GX[2], GY[1], "B127"],
  ]
    .map(
      ([x, y, mark]) =>
        `<text class="mk" x="${(x as number) + 70}" y="${(y as number) - 7}" text-anchor="middle">${mark}</text>`
    )
    .join("");

  const cx = GX[2];
  const cy = GY[2];
  return `<svg class="plan" viewBox="0 34 760 596" role="img" aria-labelledby="plan-title plan-desc">
<title id="plan-title">Example Level 2 erection plan</title>
<desc id="plan-desc">A framing plan on grids A to E and 1 to 4, split into four erection sequences. Sequence 1 is complete, sequence 2 is being set, sequence 3 has steel on site and an open RFI at grid C/3, and sequence 4 is held because load 7 is promised after its need date.</desc>
${zones}${bubbles}${dims}
${all.map(line).join("")}
${columns}${marks}${zoneLabels}
<path class="cloud" d="${cloud(cx, cy, 30, 26)}"/>
<path class="lead" d="M${cx + 24} ${cy - 20}L${cx + 62} ${cy - 62}H${cx + 196}"/>
<path class="delta" d="M${cx + 66} ${cy - 70}l9 -16l9 16z"/><text class="dn" x="${cx + 75}" y="${cy - 73}" text-anchor="middle">2</text>
<text class="note" x="${cx + 90}" y="${cy - 70}">RFI 014 open</text>
<text class="note sub" x="${cx + 66}" y="${cy - 46}">Moment connection at C/3</text>
<text class="note" x="${GX[3] + 70}" y="${GY[0] + 50}" text-anchor="middle">Load 7 at risk</text>
<text class="note sub" x="${GX[3] + 70}" y="${GY[0] + 69}" text-anchor="middle">Needed Dec 14</text>
<text class="note sub" x="${GX[3] + 70}" y="${GY[0] + 86}" text-anchor="middle">Promised Dec 17</text>
<g class="tb"><rect x="396" y="556" width="340" height="60"/><path d="M396 586H736M596 556V616M648 586V616"/>
<text class="tl" x="406" y="569">Sheet title</text><text class="tv" x="406" y="581">Level 2 erection plan</text>
<text class="tl" x="606" y="569">Sheet</text><text class="tv" x="606" y="581">E-201</text>
<text class="tl" x="406" y="599">Job</text><text class="tv" x="406" y="611">Example job, Warehouse B</text>
<text class="tl" x="606" y="599">Rev</text><text class="tv" x="606" y="611">2</text>
<text class="tl" x="658" y="599">Status</text><text class="tv" x="658" y="611">Released</text></g>
</svg>`;
}

// ---------------------------------------------------------------------------------------------
// The three-week look-ahead example. Fifteen work days starting Monday, December 7.
// ---------------------------------------------------------------------------------------------
type Row = {
  name: string;
  where: string;
  start: number;
  days: number;
  hold?: { kind: string; reason: string };
};
const LOOKAHEAD: Row[] = [
  { name: "Seq 2", where: "Level 2 framing, B to C", start: 1, days: 3 },
  {
    name: "Seq 3",
    where: "Level 2 framing, C to D",
    start: 4,
    days: 4,
    hold: { kind: "Open RFI", reason: "RFI 014: moment connection at C/3" },
  },
  {
    name: "Seq 4",
    where: "Level 2 framing, D to E",
    start: 8,
    days: 3,
    hold: {
      kind: "At-risk load",
      reason: "Load 7 promised Dec 17, needed Dec 14",
    },
  },
  { name: "Deck", where: "Level 2 metal deck", start: 9, days: 5 },
  {
    name: "Stair 2",
    where: "Stair 2, levels 1 to 2",
    start: 11,
    days: 4,
    hold: { kind: "Drawing not released", reason: "S-501 is in review" },
  },
];

const lookahead =
  () => `<div class="la" role="table" aria-label="Example three-week look-ahead">
<div class="la-head" role="row"><span role="columnheader">Week of Dec 7</span><span role="columnheader">Week of Dec 14</span><span role="columnheader">Week of Dec 21</span></div>
${LOOKAHEAD.map(
  row => `<div class="la-row${row.hold ? " held" : ""}" role="row">
<span class="la-name" role="cell"><strong>${e(row.name)}</strong> ${e(row.where)}</span>
<span class="la-state" role="cell">${
    row.hold
      ? `<b>${e(row.hold.kind)}</b><span>${e(row.hold.reason)}</span>`
      : `<em>Clear to start</em>`
  }</span>
<span class="la-track" role="cell" aria-label="Work days ${row.start} to ${row.start + row.days - 1} of 15"><i style="grid-column:${row.start}/span ${row.days}"></i></span>
</div>`
).join("")}
</div>`;

// ---------------------------------------------------------------------------------------------
// The continuation sheet example. Retainage is 5% of completed and stored; the totals are computed
// from the rows so the sheet always adds up.
// ---------------------------------------------------------------------------------------------
const SOV: [string, string, number, number, number, number][] = [
  ["1", "Mobilization", 18500, 18500, 0, 0],
  ["2", "Columns and Level 2 framing", 142000, 85200, 42600, 0],
  ["3", "Roof framing", 96000, 0, 19200, 0],
  ["4", "Metal deck", 64000, 0, 0, 22400],
  ["5", "Stairs and rails", 38500, 0, 0, 0],
  ["CO 1", "Added moment connections", 12400, 0, 6200, 0],
];
const usd = (n: number) => (n === 0 ? "–" : n.toLocaleString("en-US"));

function continuationSheet() {
  const rows = SOV.map(([item, description, c, d, eThis, f]) => {
    const g = d + eThis + f;
    return { item, description, c, d, e: eThis, f, g, h: c - g, i: g * 0.05 };
  });
  const sum = (key: "c" | "d" | "e" | "f" | "g" | "h" | "i") =>
    rows.reduce((total, row) => total + row[key], 0);
  const pct = (g: number, c: number) => `${Math.round((g / c) * 100)}%`;
  return `<div class="sheet-scroll"><table class="g703">
<caption>Application 3, period ending November 30. Example job.</caption>
<thead><tr><th scope="col">Item</th><th scope="col">Description of work</th><th scope="col">Scheduled value</th><th scope="col">Previous</th><th scope="col">This period</th><th scope="col">Stored</th><th scope="col">Completed and stored</th><th scope="col">%</th><th scope="col">Balance</th><th scope="col">Retainage</th></tr></thead>
<tbody>${rows
    .map(
      r =>
        `<tr${r.e || r.f ? ' class="now"' : ""}><td>${r.item}</td><th scope="row">${e(r.description)}</th><td>${usd(r.c)}</td><td>${usd(r.d)}</td><td${r.e ? ' class="hl"' : ""}>${usd(r.e)}</td><td${r.f ? ' class="hl"' : ""}>${usd(r.f)}</td><td>${usd(r.g)}</td><td>${pct(r.g, r.c)}</td><td>${usd(r.h)}</td><td>${usd(r.i)}</td></tr>`
    )
    .join("")}</tbody>
<tfoot><tr><td></td><th scope="row">Total</th><td>${usd(sum("c"))}</td><td>${usd(sum("d"))}</td><td>${usd(sum("e"))}</td><td>${usd(sum("f"))}</td><td>${usd(sum("g"))}</td><td>${pct(sum("g"), sum("c"))}</td><td>${usd(sum("h"))}</td><td>${usd(sum("i"))}</td></tr></tfoot>
</table></div>`;
}

// ---------------------------------------------------------------------------------------------
// Plans, from the catalog.
// ---------------------------------------------------------------------------------------------
const PLAN_BLURB: Record<"pro" | "team" | "enterprise", string> = {
  pro: "One project manager running their own jobs.",
  team: "The office, the yard and the field on the same jobs.",
  enterprise: "Larger contractors that connect it to their other systems.",
};

function planColumn(key: "pro" | "team" | "enterprise", cta: string) {
  const plan = DEFAULT_PLANS[key as PlanKey];
  const price = LIST_PRICES[key];
  const perSeat = plan.seats === "subscription";
  const unit = perSeat ? " per seat" : "";
  const seats = perSeat
    ? `From ${plan.minSeats ?? 1} seats`
    : `${plan.seats} seat`;
  const extras = plan.modules.map(m =>
    m === "assistant"
      ? "Assistant that answers from your job data"
      : MODULE_LABELS[m]
  );
  // Team is the plan the page leads with: the first one that puts office, yard and field together.
  const featured = key === "team";
  return `<section class="plan-col${featured ? " featured" : ""}" aria-labelledby="plan-${key}">
${featured ? BOLTS : ""}<h3 id="plan-${key}">${e(plan.label)}</h3>
<p class="plan-for">${e(PLAN_BLURB[key])}</p>
<p class="price mo"><b>$${price.month}</b> a month${unit}</p>
<p class="price yr"><b>$${price.year}</b> a year${unit}</p>
<p class="seats">${e(seats)}${plan.fieldSeats === "per_seat" ? ` · ${FIELD_SEATS_PER_SEAT} field sign-ins free with each` : ""}</p>
<ul>${extras.map(x => `<li>${e(x)}</li>`).join("")}</ul>
${cta.replace('class="btn go"', `class="btn ${featured ? "go" : "line"} wide"`)}
</section>`;
}

/** The four corner bolts on a plate. */
/** Real product screens, shown one at a time: file name, natural size, picker label, alt text, caption. */
const SCREENS: [string, number, number, string, string, string][] = [
  [
    "schedule",
    1800,
    793,
    "Schedule",
    "The erection schedule: tasks by building with durations, dates, percent complete and dependency lines on a Gantt chart.",
    "The erection schedule, with dependency lines between tasks and a critical path view.",
  ],
  [
    "model",
    1800,
    808,
    "3D model",
    "An uploaded steel model in the 3D viewer with one beam selected, showing its mark, profile and material.",
    "An uploaded IFC model. Pick a piece to see its mark, profile and material.",
  ],
  [
    "report",
    1218,
    970,
    "Daily report",
    "A printed daily field report with crew hours, equipment and work performed.",
    "The printed daily field report: crew and hours, equipment and work performed. Names shown are examples.",
  ],
  [
    "overview",
    1800,
    575,
    "Job overview",
    "Part of the job overview: erection sequences with dates, health and loads, and the open job logs.",
    "From the job overview: erection sequences with their health and loads, and the open job logs.",
  ],
];

function screens() {
  const radios = SCREENS.map(
    ([key], i) =>
      `<input class="bill" type="radio" name="shot" id="shot-${key}"${i === 0 ? " checked" : ""}>`
  ).join("\n");
  const labels = SCREENS.map(
    ([key, , , label]) => `<label for="shot-${key}">${e(label)}</label>`
  ).join("");
  const figures = SCREENS.map(
    ([key, w, h, , alt, caption]) =>
      `<figure class="sheet shot shot-${key}"><img src="/site/screens/${key}.webp" width="${w}" height="${h}" alt="${e(alt)}" loading="lazy"><figcaption>${e(caption)}</figcaption></figure>`
  ).join("\n");
  return `${radios}
<div class="toggle-row"><div class="toggle" role="group" aria-label="Product screen">${labels}</div></div>
<div class="shots">
${figures}
</div>`;
}

const SHOT_KEYS = SCREENS.map(([key]) => key);
const SHOT_CSS = `
${SHOT_KEYS.map(k => `#shot-${k}:checked~.toggle-row label[for=shot-${k}]`).join(",")}{background:var(--gold);color:#14110A}
${SHOT_KEYS.map(k => `#shot-${k}:focus-visible~.toggle-row label[for=shot-${k}]`).join(",")}{outline:2px solid #fff;outline-offset:3px}
.shots{margin-top:1.25rem}
.shot{display:none}
${SHOT_KEYS.map(k => `#shot-${k}:checked~.shots .shot-${k}`).join(",")}{display:block}
.shot img{display:block;width:100%;height:auto;background:#fff}
.shot-report img{max-width:47.5rem;margin-inline:auto}
#screens .toggle{flex-wrap:wrap}
`;

const BOLTS = `<span class="bolt tl"></span><span class="bolt tr"></span><span class="bolt bl"></span><span class="bolt br"></span>`;

// ---------------------------------------------------------------------------------------------
// The page.
// ---------------------------------------------------------------------------------------------
const FONT = (family: string, weight: number, file: string) =>
  `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(/site/fonts/${file}.woff2) format("woff2")}`;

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

export function landingPage(options: LandingOptions) {
  const { trialDays, contactEmail } = options;
  const { selfServe, mail, primary, fine } = accessWording(options);
  const trial = DEFAULT_PLANS.trial;
  const team = DEFAULT_PLANS.team;
  const exampleSeats = 3;
  const firstStep = selfServe
    ? `<h3>Start the trial</h3><p>Name your company and sign in. ${trialDays} days, every module, ${trial.seats} seats, no card.</p>`
    : `<h3>Ask for access</h3><p>Write to us and we send you an access code. Then ${trialDays} days, every module, ${trial.seats} seats, no card.</p>`;

  const faqs: { q: string; a: string }[] = [
    {
      q: `Is it for erectors or fabricators?`,
      a: `Erectors. It is built around the erection job: sequences, loads, lift plans, daily reports and pay applications. It tracks the fabricator's release and delivery dates because they drive the field. It does not run a fabrication shop.`,
    },
    {
      q: `Can I bring in the schedule I already have?`,
      a: `Yes. Save it from Microsoft Project in XML format, or use a spreadsheet saved as CSV. Tasks, outline, durations, links, milestones and percent complete come across.`,
    },
    {
      q: `Can I load a model?`,
      a: `Yes. Load an IFC or GLB model, up to 150 MB, and work from it in the browser. The 3D model workspace is on the Team and Enterprise plans.`,
    },
    {
      q: `Do I have to move every job at once?`,
      a: `No. Start with one job. Seats are per person, not per job, so adding the next job costs nothing more. The crew on it sign in free.`,
    },
    {
      q: `What happens when the trial ends?`,
      a: `Pick a plan and keep working. If you do not, the workspace becomes read-only: your people can still sign in and read what is there.`,
    },
    {
      q: `How do my people sign in?`,
      a: `Everyone uses this address. After signing in, each person is taken to their own company's workspace. The administrator invites the rest of the team from inside the workspace, up to the number of seats on the plan (${team.minSeats} or more on Team), plus foremen and crew on field sign-ins.`,
    },
    {
      q: `Who do I talk to?`,
      a: `Write to <a href="${mail}">${e(contactEmail)}</a>. A person reads it.`,
    },
  ];
  // What search engines read: the one address that counts, and the product described as data.
  const site = options.canonicalOrigin ?? options.origin ?? "";
  const plain = (html: string) =>
    html
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"');
  const seo = site
    ? `<link rel="canonical" href="${e(site)}/">
<meta property="og:url" content="${e(site)}/">
<script type="application/ld+json">${structuredData({
        origin: site,
        description: DESCRIPTION,
        contactEmail,
        faqs: faqs.map(f => ({ question: plain(f.q), answer: plain(f.a) })),
      })}</script>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SteelBuild Pro: project management for steel erectors</title>
<meta name="description" content="${DESCRIPTION}">
<meta property="og:title" content="SteelBuild Pro: know what is holding up the iron">
<meta property="og:description" content="Project management for steel erectors. One job record from the first drawing to the last pay application.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SteelBuild Pro">
<meta property="og:image" content="${e(site)}/site/og.jpg">
<meta property="og:image:alt" content="SteelBuild Pro: project management for steel erectors">
<meta name="twitter:title" content="SteelBuild Pro: know what is holding up the iron">
<meta name="twitter:description" content="Project management for steel erectors. One job record from the first drawing to the last pay application.">
<meta name="twitter:image" content="${e(site)}/site/og.jpg">
${seo}
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0B0E11">
<link rel="icon" href="/site/icon.png">
<link rel="preload" href="/site/fonts/barlow-condensed-latin-700.woff2" as="font" type="font/woff2" crossorigin>
<style>${LANDING_CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<div class="wrap">
<a class="logo" href="/" aria-label="SteelBuild Pro home"><img src="/site/badge.webp" width="480" height="317" alt="SteelBuild Pro"></a>
<nav aria-label="Page"><a class="link" href="#lookahead">Look-ahead</a><a class="link" href="#covers">What it covers</a><a class="link" href="#payapp">Pay applications</a><a class="link" href="#pricing">Pricing</a><a class="link" href="#questions">Questions</a><a class="btn line small" href="/signin">Sign in</a></nav>
</div>
</header>
<main id="main">
<section class="hero plate band" id="top">
<div class="wrap">
<div>
<p class="eye">Project management for structural steel</p>
<h1 class="h">Know what is holding up <em>the iron.</em></h1>
<p class="lede">SteelBuild Pro is project management for steel erectors. The schedule, drawings, loads, lift plans, daily reports and pay applications sit on one job record, so an open RFI or a late load shows up on the look-ahead before it costs you a crane day.</p>
<div class="cta">${primary}<a class="btn line" href="#lookahead">See how it works</a></div>
<p class="fine">${fine}</p>
</div>
<figure class="sheet">${BOLTS}${erectionPlan()}<figcaption>An example job. Sequence 2 is going up, sequence 3 is waiting on an RFI answer and sequence 4 is waiting on a load.</figcaption></figure>
</div>
</section>

<div class="strip" aria-hidden="true"><div class="wrap"><span>Schedule</span><span>Drawings</span><span>RFIs</span><span>Deliveries</span><span>Lift plans</span><span>Daily reports</span><span>Pay applications</span></div></div>

<section class="band" id="lookahead" aria-labelledby="la-h">
<div class="wrap">
<div class="split">
<div>
<p class="eye">Look-ahead</p>
<h2 class="h" id="la-h">The three-week look-ahead checks itself.</h2>
<p class="lede">Every activity in the next three weeks is checked against the rest of the job. If something is in the way, the look-ahead says what it is and links to it.</p>
<div class="points">
<div><h3>Open RFIs</h3><p>An unanswered RFI holds the work it is tied to.</p></div>
<div><h3>Drawings that are not released</h3><p>Sheets still in detailing, in review or sent back for revision.</p></div>
<div><h3>Late and at-risk loads</h3><p>A load past its need-on-site date, promised after it, or received short or damaged.</p></div>
</div>
</div>
${lookahead()}
</div>
<div class="two">
<div><h3>The job on spreadsheets</h3><ul>
<li>The RFI log is one file and the schedule is another. Nobody connects RFI 014 to sequence 3 until the crew is standing by.</li>
<li>The fabricator's promise date for a load lives in an email thread.</li>
<li>Friday's daily report is a photo of a paper form, sent Monday.</li>
<li>This month's pay application is rebuilt from last month's spreadsheet, and the retainage is checked by hand.</li>
</ul></div>
<div>${BOLTS}<h3>The job on one record</h3><ul>
<li>The look-ahead marks sequence 3 as held the day the RFI is tied to it, and links to the RFI.</li>
<li>Every load sits against the date its sequence needs it. A promise after that date shows as at risk.</li>
<li>The foreman files the daily report from the deck, with photos, signal or not.</li>
<li>Application 4 starts where application 3 ended. Retainage and totals work themselves out.</li>
</ul></div>
</div>
</div>
</section>

<section class="band" id="screens" aria-labelledby="scr-h">
<div class="wrap">
<p class="eye">The product</p>
<h2 class="h" id="scr-h">See the real screens.</h2>
${screens()}
</div>
</section>

<section class="band plate" id="covers" aria-labelledby="cov-h">
<div class="wrap">
<p class="eye">What it covers</p>
<h2 class="h" id="cov-h" style="max-width:47.5rem">One record from the first drawing to the last pay application.</h2>
<p class="lede" style="margin-top:1.625rem;max-width:38.75rem">Each part of the job feeds the next one. Nobody retypes a need date from the schedule into a delivery log.</p>
<div class="cols">
<div><h3>Before steel ships</h3>
<h4>Schedule</h4><p>Tasks, links, constraints and baselines. Bring an existing schedule in from Microsoft Project or a spreadsheet.</p>
<h4>Drawings</h4><p>A sheet log for erection and shop sets with revisions, and a status on every sheet from detailing through released.</p>
<h4>RFIs, submittals and change orders</h4><p>Logged per job and tied to the work they affect.</p>
<h4>Readiness</h4><p>Drawing approval, material, shop fabrication and site readiness tracked as gates on the tasks that wait on them.</p>
<h4>3D model</h4><p>Load an IFC or GLB model and work from it in the browser.</p>
</div>
<div><h3>While it goes up</h3>
<h4>Sequences and tasks</h4><p>The job broken into erection sequences, with the tasks, drawings and loads that belong to each.</p>
<h4>Deliveries</h4><p>Every load against the date its sequence needs it on site, with what was promised and what arrived.</p>
<h4>Lift plans</h4><p>Draft, review and issue crane lift plans, with checks against the load chart and the lift path. A planning aid; the operator still works from the crane's own chart.</p>
<h4>Daily reports</h4><p>Crew, work done and photos from the field. Reports can be saved on the device without a signal and sent when it comes back.</p>
<h4>Timesheets and equipment</h4><p>Hours and equipment kept next to the work they were spent on.</p>
</div>
<div><h3>Getting paid</h3>
<h4>Schedule of values</h4><p>Base contract lines and change orders in one schedule.</p>
<h4>Pay applications</h4><p>Built in the G702 and G703 layout, with previous billing, this period, stored material and retainage worked out for you.</p>
<h4>Job cost</h4><p>Expenses and financials for the job in the same place as the billing.</p>
<h4>Reports and dashboards</h4><p>Job and company reports you can lay out yourself, and print.</p>
</div>
</div>
</div>
</section>

<section class="band light" id="payapp" aria-labelledby="pay-h">
<div class="wrap">
<div class="pay-top">
<div><p class="eye">Pay applications</p><h2 class="h" id="pay-h">The pay app adds up before you send it.</h2></div>
<div><p>Enter what was done this period and what is stored. Previous applications carry forward, and the continuation sheet, retainage and cover-sheet totals follow.</p>
<ul>
<li>Change orders sit in their own section of the schedule of values.</li>
<li>Retainage is set separately for completed work and stored material.</li>
<li>Applications are cumulative, so application 4 starts where application 3 ended.</li>
</ul></div>
</div>
${continuationSheet()}
</div>
</section>

<section class="band" aria-label="In the field, in the office and your data">
<div class="wrap cards">
<div class="card"><h3>For the trailer and the deck</h3><p>The foreman files the daily report from a phone or tablet. The project manager sees it on the job the same day, next to the schedule and the loads it refers to.</p><small>Saving without a signal covers daily reports and photos. The rest of the app needs a connection.</small></div>
<div class="card"><h3>Ask the job a question</h3><p>The assistant answers from your live job data, reads the text of drawings and documents, and drafts letters and reports for you to edit.</p><small>It can look things up and write drafts. It cannot change job records.</small></div>
<div class="card"><h3>Your data stays yours</h3><p>Every company gets its own workspace and its own database. An encrypted off-site backup of each company's data is taken once a day and about 14 days of them are kept.</p><small>That describes current practice. It is not a recovery-time commitment; the <a href="/legal/terms">terms</a> have the details.</small></div>
</div>
</section>

<section class="band plate" id="start" aria-labelledby="start-h">
<div class="wrap">
<p class="eye">Getting started</p>
<h2 class="h" id="start-h" style="max-width:45rem">Start with one job.</h2>
<ol class="steps">
<li>${firstStep}</li>
<li><h3>Bring in what you have</h3><p>Load the schedule from Microsoft Project or a spreadsheet, start the drawing log, and add the loads with their need-on-site dates.</p></li>
<li><h3>Read the look-ahead</h3><p>Open the three-week look-ahead. Anything waiting on an RFI, a drawing or a load is marked, with a link to what is in the way.</p></li>
</ol>
<div class="start-cta">${primary}<span>One job is enough to see it work. Your other jobs can follow when you are ready.</span></div>
</div>
</section>

<section class="band" id="pricing" aria-labelledby="price-h">
<div class="wrap">
<div class="price-top"><div>
<p class="eye">Pricing</p>
<h2 class="h" id="price-h">Priced by the seat.</h2>
<p class="lede">Try it for ${trialDays} days with every module and ${trial.seats} seats. No card to start.</p>
</div></div>
<input class="bill" type="radio" name="bill" id="bill-month" checked>
<input class="bill" type="radio" name="bill" id="bill-year">
<div class="toggle-row"><div class="toggle" role="group" aria-label="Billing period"><label for="bill-month">Monthly</label><label for="bill-year">Yearly</label></div><span class="toggle-note">Yearly is the price of ten months.</span></div>
<div class="plans">${planColumn("pro", primary)}${planColumn("team", primary)}${planColumn("enterprise", primary)}</div>
<div class="every">
<p><strong>Every plan has</strong> the schedule and look-ahead, sequences and tasks, drawings, deliveries, lift plans, daily reports, RFI and submittal logs, documents, timesheets and reports.</p>
<p><strong>For example,</strong> a project manager and two people in the office on Team is ${exampleSeats} seats, and their foremen and crew sign in at no charge: $${(LIST_PRICES.team.month * exampleSeats).toLocaleString("en-US")} a month, or $${(LIST_PRICES.team.year * exampleSeats).toLocaleString("en-US")} for the year. A seat is one person in the office: someone who runs the schedule, approves reports and hours, or sees job cost. Foremen and crew who turn in daily reports, deliveries, progress and their own hours sign in free, up to ${FIELD_SEATS_PER_SEAT} for each seat. Prices are in US dollars and do not include sales tax, which is added at checkout where it applies. Change plans or seats, or cancel at the end of a period, from the billing page in your workspace.</p>
</div>
</div>
</section>

<section class="band" id="questions" aria-labelledby="q-h">
<div class="wrap qa-wrap">
<div><p class="eye">Questions</p><h2 class="h" id="q-h">Straight answers.</h2></div>
<div class="qa">
${faqs.map(f => `<div><h3>${f.q}</h3><p>${f.a}</p></div>`).join("\n")}
</div>
</div>
</section>

<section class="close plate" id="access" aria-labelledby="close-h">
<div class="wrap">
<img src="/site/badge.webp" width="480" height="317" alt="SteelBuild Pro" loading="lazy">
<h2 class="h" id="close-h">Put your next job on it.</h2>
<p class="lede">Set up a job, bring in the schedule and the drawing log, and see what the look-ahead tells you on Monday.</p>
<div class="cta">${primary}<a class="btn line" href="/signin">Sign in</a></div>
<p class="from">SteelBuild Pro is built by a steel project manager who started out as an ironworker. It is made for the way erection jobs actually run.</p>
</div>
</section>
</main>
<footer><div class="wrap"><nav aria-label="More about the product">${FEATURE_LINKS.map(l => `<a href="${l.href}">${l.label}</a>`).join("")}</nav></div><div class="wrap"><span>© ${new Date().getFullYear()} SteelBuild Pro</span><nav aria-label="Legal"><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/dpa">Data processing</a><a href="${mail}">${e(contactEmail)}</a></nav></div></footer>
</body>
</html>`;
}
