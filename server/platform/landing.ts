import { DEFAULT_PLANS, MODULE_LABELS, type PlanKey } from "../../shared/plans";
import { escapeHtml } from "../services/mail";

/**
 * The public front page at the platform address. Server-rendered HTML and CSS with no script: the
 * billing toggle is two radio buttons and the questions are <details>. The page is sent with its own
 * Content-Security-Policy (see landingPolicy) that adds only same-origin fonts and images.
 *
 * Everything the page says about the product is read from the code where it can be (plan seats and
 * modules come from shared/plans.ts). The example job in the drawings and tables is invented.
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
};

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
        `<text class="zl${i === 3 ? " hold" : ""}" x="${(GX[i] + GX[i + 1]) / 2}" y="${bottom + 30}" text-anchor="middle">${label}</text>`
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
        `<tr${r.e || r.f ? ' class="now"' : ""}><td>${r.item}</td><th scope="row">${e(r.description)}</th><td>${usd(r.c)}</td><td>${usd(r.d)}</td><td>${usd(r.e)}</td><td>${usd(r.f)}</td><td>${usd(r.g)}</td><td>${pct(r.g, r.c)}</td><td>${usd(r.h)}</td><td>${usd(r.i)}</td></tr>`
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

function planColumn(key: "pro" | "team" | "enterprise") {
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
  return `<section class="plan-col" aria-labelledby="plan-${key}">
<h3 id="plan-${key}">${e(plan.label)}</h3>
<p class="plan-for">${e(PLAN_BLURB[key])}</p>
<p class="price mo"><b>$${price.month}</b> a month${unit}</p>
<p class="price yr"><b>$${price.year}</b> a year${unit}</p>
<p class="seats">${e(seats)}</p>
<ul>${extras.map(x => `<li>${e(x)}</li>`).join("")}</ul>
</section>`;
}

// ---------------------------------------------------------------------------------------------
// The page.
// ---------------------------------------------------------------------------------------------
const CSS = `
@font-face{font-family:"Big Shoulders Display";font-weight:700;font-display:swap;src:url(/site/fonts/big-shoulders-display-latin-700-normal.woff2) format("woff2")}
@font-face{font-family:"Big Shoulders Display";font-weight:800;font-display:swap;src:url(/site/fonts/big-shoulders-display-latin-800-normal.woff2) format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-weight:400;font-display:swap;src:url(/site/fonts/ibm-plex-sans-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-weight:500;font-display:swap;src:url(/site/fonts/ibm-plex-sans-latin-500-normal.woff2) format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-weight:600;font-display:swap;src:url(/site/fonts/ibm-plex-sans-latin-600-normal.woff2) format("woff2")}
:root{--bond:#eef1f2;--sheet:#fff;--ink:#17212b;--soft:#4a5a69;--line:#8a9cad;--rule:#cfd7dd;--plate:#16202b;--plate2:#1f2c3a;--yellow:#f5bb00;--blue:#1f4e79;--red:#b3361f;--green:#1f7a45;
--display:"Big Shoulders Display","Arial Narrow",Impact,sans-serif;--text:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--bond);color:var(--ink);font:400 1.0625rem/1.6 var(--text);-webkit-font-smoothing:antialiased}
a{color:var(--blue);text-underline-offset:.18em}
a:focus-visible,summary:focus-visible,label:focus-within{outline:3px solid var(--blue);outline-offset:3px}
.wrap{max-width:74rem;margin:0 auto;padding:0 1.5rem}
h1,h2{font-family:var(--display);font-weight:800;line-height:.95;letter-spacing:.002em;margin:0;text-wrap:balance}
h1{font-size:clamp(3.1rem,7.4vw,6.4rem)}
h2{font-size:clamp(2.3rem,4.4vw,3.75rem)}
h3{font:600 1.0625rem/1.3 var(--text);margin:0}
p{margin:0}
.lede{font-size:1.1875rem;line-height:1.55;color:var(--soft);max-width:34rem}
.skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:1rem;background:var(--sheet);padding:.5rem .75rem;z-index:5}

.btn{display:inline-block;font:600 1rem/1 var(--text);padding:.95rem 1.35rem;border-radius:3px;text-decoration:none;border:2px solid var(--ink);color:var(--ink);background:transparent}
.btn.go{background:var(--yellow);border-color:var(--yellow)}
.btn:hover{background:var(--ink);border-color:var(--ink);color:#fff}
.dark .btn{border-color:#fff;color:#fff}.dark .btn.go{color:var(--ink);border-color:var(--yellow)}.dark .btn:hover{background:#fff;border-color:#fff;color:var(--ink)}

.top{display:flex;align-items:center;gap:2rem;padding-block:1.4rem}
.mark{display:flex;align-items:center;gap:.6rem;font:800 1.6rem/1 var(--display);letter-spacing:.02em;color:var(--ink);text-decoration:none;margin-right:auto}
.mark svg{width:1.6rem;height:1.05rem;flex:none}
.top nav{display:flex;gap:1.75rem}
.top nav a{color:var(--ink);text-decoration:none;font-weight:500;font-size:.975rem}
.top nav a:hover{text-decoration:underline}
.top .btn{padding:.7rem 1rem;font-size:.95rem}

.hero{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:3rem;align-items:center;padding-block:2.5rem 5rem}
.hero .lede{margin-top:1.6rem}
.cta{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:2.1rem}
.fine{margin-top:1rem;font-size:.9375rem;color:var(--soft)}
.sheet{background:var(--sheet);border:1px solid var(--ink);padding:.9rem;box-shadow:10px 10px 0 rgba(23,33,43,.08)}
.sheet figcaption{font-size:.875rem;color:var(--soft);padding:.7rem .3rem .1rem;max-width:40rem}
.plan{display:block;width:100%;height:auto;font-family:var(--text)}
.plan .grid{stroke:var(--line);stroke-width:.8;stroke-dasharray:14 4 2 4;fill:none}
.plan .bub{fill:var(--sheet);stroke:var(--ink);stroke-width:1.2}
.plan .bt{font-weight:600;font-size:15px;fill:var(--ink)}
.plan .dim{stroke:var(--soft);stroke-width:1;fill:none}
.plan .dt,.plan .mk{font-size:11.5px;fill:var(--soft)}
.plan .zone{fill:none}
.plan .z2{fill:rgba(245,187,0,.16)}
.plan .z4{fill:rgba(179,54,31,.05)}
.plan .zl{font-size:13px;font-weight:500;fill:var(--soft)}
.plan .zl.hold,.plan .note{fill:var(--red)}
.plan .m,.plan .col{fill:none;stroke:var(--ink);stroke-width:3.2;stroke-linecap:butt}
.plan .col{stroke-width:2.6}
.plan .site{stroke:var(--line);stroke-width:1.8}
.plan .out,.plan .yard{stroke:var(--line);stroke-width:1.5;stroke-dasharray:5 5}
.plan .set{animation:set .5s ease-out both;animation-delay:calc(.7s + var(--i)*.19s)}
@keyframes set{from{stroke:var(--line);stroke-width:1.5;stroke-dasharray:5 5}60%{stroke:#c79500;stroke-width:4.4;stroke-dasharray:none}to{stroke:var(--ink);stroke-width:3.2;stroke-dasharray:none}}
.plan .cloud,.plan .lead{fill:none;stroke:var(--red);stroke-width:1.4}
.plan .delta{fill:var(--sheet);stroke:var(--red);stroke-width:1.2}
.plan .dn{font-size:10px;font-weight:600;fill:var(--red)}
.plan .note{font-size:13.5px;font-weight:600;paint-order:stroke;stroke:#fff;stroke-width:5px;stroke-linejoin:round}
.plan .mk{paint-order:stroke;stroke:#fff;stroke-width:4px}
.plan .note.sub{font-weight:400;font-size:12.5px}
.plan .tb rect,.plan .tb path{fill:var(--sheet);stroke:var(--ink);stroke-width:1}
.plan .tl{font-size:8.5px;fill:var(--soft)}
.plan .tv{font-size:11.5px;font-weight:600;fill:var(--ink)}

.band{padding:6rem 0}
.dark{background:var(--plate);color:#eef2f5}
.dark .lede{color:#b9c6d2}
.split{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:3.5rem;align-items:start}
.split .lede{margin-top:1.4rem}
.checks{list-style:none;padding:0;margin:2rem 0 0;display:grid;gap:1.1rem;max-width:30rem}
.checks li{padding-left:1.1rem;border-left:3px solid var(--yellow)}
.checks b{display:block;font-weight:600}
.checks span{color:#b9c6d2;font-size:1rem}

.la{background:var(--plate2);border:1px solid #33465a;font-size:.9375rem}
.la-head{display:grid;grid-template-columns:repeat(3,1fr);padding:.75rem 1.25rem;font-size:.8125rem;color:#9fb0c0;border-bottom:1px solid #33465a}
.la-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.7rem 1.5rem;padding:1rem 1.25rem .95rem}
.la-row+.la-row{border-top:1px solid #2b3b4d}
.la-name{color:#b9c6d2;line-height:1.35}
.la-name strong{display:block;color:#fff;font-weight:600}
.la-track{grid-column:1/-1;display:grid;grid-template-columns:repeat(15,1fr);height:.9rem;background:linear-gradient(90deg,#263648 calc(33.333% - 1px),#16202b calc(33.333% - 1px),#16202b calc(33.333% + 1px),#263648 calc(33.333% + 1px),#263648 calc(66.666% - 1px),#16202b calc(66.666% - 1px),#16202b calc(66.666% + 1px),#263648 calc(66.666% + 1px))}
.la-track i{background:#8fa5b8}
.held .la-track i{background:repeating-linear-gradient(135deg,#ee8d76 0 6px,#b3361f 6px 12px)}
.la-state{line-height:1.35}
.la-state em{font-style:normal;color:#8fd3a8}
.la-state b{display:block;color:#ffb4a2;font-weight:600}
.la-state span{color:#b9c6d2;font-size:.875rem}

.record h2{max-width:46rem}
.record .lede{margin-top:1.4rem;max-width:40rem}
.phases{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3rem;margin-top:3.5rem}
.phase{border-top:3px solid var(--ink);padding-top:1.1rem}
.phase h3{font:700 1.9rem/1 var(--display);letter-spacing:.01em}
.phase dl{margin:1.4rem 0 0}
.phase dt{font-weight:600;margin-top:1.15rem}
.phase dd{margin:.15rem 0 0;color:var(--soft);font-size:1rem;line-height:1.5}

.paid{background:var(--sheet);border-top:1px solid var(--rule);border-bottom:1px solid var(--rule)}
.pay-top{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:3.5rem;margin-bottom:3rem}
.sheet-scroll{overflow-x:auto;border:1px solid var(--ink)}
.g703{border-collapse:collapse;width:100%;min-width:50rem;font-size:.9375rem;font-variant-numeric:tabular-nums;background:var(--sheet)}
.g703 caption{caption-side:bottom;text-align:left;padding:.7rem .8rem;color:var(--soft);font-size:.875rem;border-top:1px solid var(--rule)}
.g703 th,.g703 td{padding:.55rem .7rem;text-align:right;border-bottom:1px solid var(--rule);white-space:nowrap}
.g703 thead th{font-weight:500;font-size:.78rem;color:var(--soft);vertical-align:bottom;white-space:normal;line-height:1.25;border-bottom:1px solid var(--ink)}
.g703 th[scope=row],.g703 thead th:nth-child(2),.g703 td:first-child,.g703 thead th:first-child{text-align:left}
.g703 th[scope=row]{font-weight:500}
.g703 .now td:nth-child(5),.g703 .now td:nth-child(6){background:rgba(245,187,0,.2);font-weight:600}
.g703 tfoot td,.g703 tfoot th{font-weight:600;border-top:2px solid var(--ink);border-bottom:0}
.paid ul{margin:1.4rem 0 0;padding-left:1.1rem;color:var(--soft);max-width:30rem}
.paid li{margin:.45rem 0}

.field{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3rem}
.field h3{font:700 2.1rem/1.05 var(--display);letter-spacing:.01em}
.field p{margin-top:.9rem;color:var(--soft);max-width:31rem}
.field small{display:block;margin-top:.8rem;font-size:.875rem;color:var(--soft);max-width:31rem}

.pricing .lede{margin-top:1.2rem}
.bill{position:absolute;opacity:0;pointer-events:none}
.toggle{display:inline-flex;margin-top:2.2rem;border:2px solid var(--ink);border-radius:3px}
.toggle label{padding:.6rem 1.1rem;font-weight:600;font-size:.95rem;cursor:pointer}
#bill-month:checked~.toggle label[for=bill-month],#bill-year:checked~.toggle label[for=bill-year]{background:var(--ink);color:#fff}
#bill-month:focus-visible~.toggle label[for=bill-month],#bill-year:focus-visible~.toggle label[for=bill-year]{outline:3px solid var(--blue);outline-offset:3px}
.toggle-note{display:inline-block;margin-left:1rem;font-size:.9375rem;color:var(--soft)}
.plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin-top:2rem;background:var(--sheet);border:1px solid var(--ink)}
.plan-col{padding:2rem 1.75rem 2.2rem}
.plan-col+.plan-col{border-left:1px solid var(--rule)}
.plan-col h3{font:800 2.2rem/1 var(--display);letter-spacing:.01em}
.plan-for{margin-top:.6rem;color:var(--soft);font-size:1rem;min-height:3.1em}
.price{margin-top:1.3rem;color:var(--soft)}
.price b{font:800 3.4rem/1 var(--display);color:var(--ink);margin-right:.35rem}
.yr{display:none}
#bill-year:checked~.plans .yr{display:block}
#bill-year:checked~.plans .mo{display:none}
.seats{margin-top:.5rem;font-weight:600}
.plan-col ul{list-style:none;padding:1.2rem 0 0;margin:1.2rem 0 0;border-top:1px solid var(--rule);font-size:.975rem}
.plan-col li{margin:.5rem 0;padding-left:1.3rem;position:relative}
.plan-col li::before{content:"";position:absolute;left:0;top:.62em;width:.6rem;height:2px;background:var(--ink)}
.every{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:3rem;margin-top:2.5rem}
.every p{color:var(--soft)}
.every strong{color:var(--ink)}

.faq{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,8fr);gap:3.5rem}
.faq details{border-top:1px solid var(--line);padding:1.15rem 0}
.faq details:last-child{border-bottom:1px solid var(--line)}
.faq summary{cursor:pointer;font-weight:600;font-size:1.125rem;list-style:none;display:flex;justify-content:space-between;gap:1rem}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";font:700 1.6rem/.8 var(--display);flex:none}
.faq details[open] summary::after{content:"–"}
.faq details p{margin-top:.7rem;color:var(--soft);max-width:40rem}

.close{padding:5.5rem 0}
.close h2{max-width:40rem}
.close .lede{margin-top:1.3rem}
.from{margin-top:3.5rem;padding-top:1.5rem;border-top:1px solid #33465a;max-width:40rem;color:#b9c6d2;font-size:1rem}
footer{background:var(--plate);color:#9fb0c0;font-size:.9375rem;padding:0 0 3rem}
footer .wrap{display:flex;flex-wrap:wrap;gap:.6rem 2rem;border-top:1px solid #33465a;padding-top:1.6rem}
footer a{color:#d6dee6}
footer span:first-child{margin-right:auto}

@media (min-width:88rem){.sheet{margin-right:-5rem}}
@media (max-width:60rem){
.top nav{display:none}
.hero,.split,.field,.faq,.every,.pay-top{grid-template-columns:minmax(0,1fr);gap:2.5rem}
.hero{padding-block:1.5rem 3.5rem}
.band{padding:4rem 0}
.phases{grid-template-columns:minmax(0,1fr);gap:2.5rem}
.plans{grid-template-columns:minmax(0,1fr)}
.plan-col+.plan-col{border-left:0;border-top:1px solid var(--rule)}
.plan-for{min-height:0}
.toggle-note{display:block;margin:.8rem 0 0}
}
@media (max-width:40rem){
body{font-size:1rem}
.wrap{padding:0 1.15rem}
.top{gap:.6rem;padding-block:1rem}.mark{font-size:1.4rem}.top .btn{padding:.6rem .85rem}
.hero h1{font-size:clamp(2.9rem,15vw,4rem)}
.sheet{overflow-x:auto;margin:0 -1.15rem;border-left:0;border-right:0;box-shadow:none}
.sheet .plan{width:39rem;max-width:none}
.sheet figcaption{position:sticky;left:0;max-width:calc(100vw - 2rem)}
.la-head{font-size:.75rem;padding:.6rem .9rem}
.la-row{grid-template-columns:minmax(0,1fr);gap:.4rem;padding:.9rem}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.plan .set{animation:none}}
`;

export function landingPage(options: LandingOptions) {
  const { trialDays, contactEmail } = options;
  const selfServe = options.signupOpen && !options.needsCode;
  const mail = `mailto:${e(contactEmail)}?subject=${encodeURIComponent("SteelBuild Pro access")}`;
  const primary = selfServe
    ? `<a class="btn go" href="/signup">Start a ${trialDays}-day trial</a>`
    : `<a class="btn go" href="${mail}">Ask for access</a>`;
  const fine = selfServe
    ? `No card to start. The trial has every module and ${DEFAULT_PLANS.trial.seats} seats.`
    : options.signupOpen
      ? `We are bringing steel contractors on a few at a time. Already have an access code? <a href="/signup">Create your workspace</a>.`
      : `We are bringing steel contractors on a few at a time. Write to <a href="${mail}">${e(contactEmail)}</a>.`;
  const trial = DEFAULT_PLANS.trial;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SteelBuild Pro: project management for steel erectors and fabricators</title>
<meta name="description" content="Schedule, drawings, deliveries, lift plans, daily reports and pay applications on one job record. The look-ahead flags the open RFI, unreleased drawing or late load before it costs a crane day.">
<meta property="og:title" content="SteelBuild Pro">
<meta property="og:description" content="Project management for steel erectors and fabricators. Know what is holding up the iron.">
<meta property="og:type" content="website">
<meta name="theme-color" content="#16202b">
<link rel="icon" href="/site/icon.png">
<link rel="preload" href="/site/fonts/big-shoulders-display-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="wrap top">
<a class="mark" href="/" aria-label="SteelBuild Pro home"><svg viewBox="0 0 32 21" aria-hidden="true"><path d="M16 1 31 10.5 16 20 1 10.5Z" fill="#f5bb00" stroke="#17212b" stroke-width="2" stroke-linejoin="miter"/></svg>SteelBuild Pro</a>
<nav aria-label="Page"><a href="#lookahead">Look-ahead</a><a href="#record">What it covers</a><a href="#pricing">Pricing</a><a href="#questions">Questions</a></nav>
<a class="btn signin" href="/signin">Sign in</a>
</header>
<main id="main">
<div class="wrap hero">
<div>
<h1>Know what is holding up the iron.</h1>
<p class="lede">SteelBuild Pro is project management for steel erectors and fabricators. The schedule, drawings, loads, lift plans, daily reports and pay applications sit on one job record, so an open RFI or a late load shows up on the look-ahead before it costs you a crane day.</p>
<div class="cta">${primary}<a class="btn" href="#lookahead">See how it works</a></div>
<p class="fine">${fine}</p>
</div>
<figure class="sheet">${erectionPlan()}<figcaption>An example job. Sequence 2 is going up, sequence 3 is waiting on an RFI answer and sequence 4 is waiting on a load.</figcaption></figure>
</div>

<section class="band dark" id="lookahead" aria-labelledby="la-h">
<div class="wrap split">
<div>
<h2 id="la-h">The three-week look-ahead checks itself.</h2>
<p class="lede">Every activity in the next three weeks is checked against the rest of the job. If something is in the way, the look-ahead says what it is and links to it.</p>
<ul class="checks">
<li><b>Open RFIs</b><span>An unanswered RFI tied to the work holds it.</span></li>
<li><b>Drawings that are not released</b><span>Sheets still in detailing, in review or sent back for revision.</span></li>
<li><b>Late and at-risk loads</b><span>A load past its need-on-site date, promised after it, or received short or damaged.</span></li>
</ul>
</div>
${lookahead()}
</div>
</section>

<section class="band record" id="record" aria-labelledby="rec-h">
<div class="wrap">
<h2 id="rec-h">One record from the first drawing to the last pay application.</h2>
<p class="lede">Each part of the job feeds the next one. Nobody retypes a need date from the schedule into a delivery log.</p>
<div class="phases">
<section class="phase" aria-labelledby="ph1"><h3 id="ph1">Before steel ships</h3><dl>
<dt>Schedule</dt><dd>Tasks, links, constraints and baselines. Bring an existing schedule in from Microsoft Project or a spreadsheet.</dd>
<dt>Drawings</dt><dd>A sheet log for erection and shop sets with revisions, and a status on every sheet from detailing through released.</dd>
<dt>RFIs, submittals and change orders</dt><dd>Logged per job and tied to the work they affect.</dd>
<dt>Readiness</dt><dd>Drawing approval, material, shop fabrication and site readiness tracked as gates on the tasks that wait on them.</dd>
<dt>3D model</dt><dd>Load an IFC or GLB model and work from it in the browser.</dd>
</dl></section>
<section class="phase" aria-labelledby="ph2"><h3 id="ph2">While it goes up</h3><dl>
<dt>Sequences and tasks</dt><dd>The job broken into erection sequences, with the tasks, drawings and loads that belong to each.</dd>
<dt>Deliveries</dt><dd>Every load against the date its sequence needs it on site, with what was promised and what arrived.</dd>
<dt>Lift plans</dt><dd>Draft, review and issue crane lift plans, with checks against the load chart and the lift path. A planning aid; the operator still works from the crane's own chart.</dd>
<dt>Daily reports</dt><dd>Crew, work done and photos from the field. Reports can be saved on the device without a signal and sent when it comes back.</dd>
<dt>Timesheets and equipment</dt><dd>Hours and equipment kept next to the work they were spent on.</dd>
</dl></section>
<section class="phase" aria-labelledby="ph3"><h3 id="ph3">Getting paid</h3><dl>
<dt>Schedule of values</dt><dd>Base contract lines and change orders in one schedule.</dd>
<dt>Pay applications</dt><dd>Built in the G702 and G703 layout, with previous billing, this period, stored material and retainage worked out for you.</dd>
<dt>Job cost</dt><dd>Expenses and financials for the job in the same place as the billing.</dd>
<dt>Reports and dashboards</dt><dd>Job and company reports you can lay out yourself, and print.</dd>
</dl></section>
</div>
</div>
</section>

<section class="band paid" aria-labelledby="pay-h">
<div class="wrap">
<div class="pay-top">
<h2 id="pay-h">The pay app adds up before you send it.</h2>
<div><p class="lede">Enter what was done this period and what is stored. Previous applications carry forward, and the continuation sheet, retainage and cover-sheet totals follow.</p>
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
<div class="wrap field">
<div><h3>For the trailer and the deck</h3><p>The foreman files the daily report from a phone or tablet. The project manager sees it on the job the same day, next to the schedule and the loads it refers to.</p><small>Saving without a signal covers daily reports and photos. The rest of the app needs a connection.</small></div>
<div><h3>Ask the job a question</h3><p>The assistant answers from your live job data, reads the text of drawings and documents, and drafts letters and reports for you to edit.</p><small>It can look things up and write drafts. It cannot change job records.</small></div>
<div><h3>Your data stays yours</h3><p>Every company gets its own workspace and its own database. An encrypted off-site backup of each company's data is taken once a day and about 14 days of them are kept.</p><small>That describes current practice. It is not a recovery-time commitment; the <a href="/legal/terms">terms</a> have the details.</small></div>
</div>
</section>

<section class="band paid pricing" id="pricing" aria-labelledby="price-h">
<div class="wrap">
<h2 id="price-h">Pricing</h2>
<p class="lede">Try it for ${trialDays} days with every module and ${trial.seats} seats. No card to start.</p>
<input class="bill" type="radio" name="bill" id="bill-month" checked>
<input class="bill" type="radio" name="bill" id="bill-year">
<div class="toggle" role="group" aria-label="Billing period"><label for="bill-month">Monthly</label><label for="bill-year">Yearly</label></div>
<span class="toggle-note">Yearly is the price of ten months.</span>
<div class="plans">${planColumn("pro")}${planColumn("team")}${planColumn("enterprise")}</div>
<div class="every">
<p><strong>Every plan has</strong> the schedule and look-ahead, sequences and tasks, drawings, deliveries, lift plans, daily reports, RFI and submittal logs, documents, timesheets and reports.</p>
<p>A seat is one person who signs in. Prices are in US dollars. You can change plans or seats, or cancel at the end of a period, from the billing page in your workspace.</p>
</div>
</div>
</section>

<section class="band" id="questions" aria-labelledby="q-h">
<div class="wrap faq">
<h2 id="q-h">Questions</h2>
<div>
<details><summary>Is it for erectors or fabricators?</summary><p>It was built around erection: sequences, loads, lift plans and daily reports. Fabricators with their own erection crews, and fabricators who want the drawing log, loads and schedule in one place, use the same job record.</p></details>
<details><summary>Can I bring in the schedule I already have?</summary><p>Yes. Save it from Microsoft Project in XML format, or use a spreadsheet saved as CSV. Tasks, outline, durations, links, milestones and percent complete come across.</p></details>
<details><summary>Can I load a model?</summary><p>IFC and GLB files up to 150 MB. Large models can be slow on tablets and phones. The model workspace is part of Team and Enterprise.</p></details>
<details><summary>What happens when the trial ends?</summary><p>Pick a plan and keep working. If you do not, the workspace becomes read-only: your people can still sign in and read what is there.</p></details>
<details><summary>How do my people sign in?</summary><p>Everyone uses this address. After signing in, each person is taken to their own company's workspace. The administrator invites the rest of the team from inside the workspace.</p></details>
<details><summary>Who do I talk to?</summary><p>Write to <a href="${mail}">${e(contactEmail)}</a>. A person reads it.</p></details>
</div>
</div>
</section>

<section class="dark close" aria-labelledby="close-h">
<div class="wrap">
<h2 id="close-h">Put your next job on it.</h2>
<p class="lede">Set up a job, bring in the schedule and the drawing log, and see what the look-ahead tells you on Monday.</p>
<div class="cta">${primary}<a class="btn" href="/signin">Sign in</a></div>
<p class="from">SteelBuild Pro is built by a steel project manager who started out as an ironworker. It is made for the way erection jobs actually run.</p>
</div>
</section>
</main>
<footer><div class="wrap"><span>© ${new Date().getFullYear()} SteelBuild Pro</span><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/dpa">Data processing</a><a href="${mail}">${e(contactEmail)}</a></div></footer>
</body>
</html>`;
}
