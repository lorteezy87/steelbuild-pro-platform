/**
 * Measures every main screen against the rules in .ux-profile.md, in a real browser against the built app.
 * A company with nine jobs is created, then every main screen is opened at phone width (375) and desk width (1280)
 * in the light theme, and at desk width in the dark theme. The check fails when any screen has:
 *
 *   - sideways scroll on the page itself (a table may scroll inside its own frame)
 *   - text smaller than 12px
 *   - text below WCAG 2.1 AA contrast (4.5:1, or 3:1 for large text); disabled controls are exempt
 *   - a form control with no label a screen reader can read
 *   - an icon-only button with no name
 *
 * It measures what a browser can measure. It does not judge layout, wording or whether a screen looks
 * finished: those still need a person, or the ux-audit skill with screenshots.
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-ux.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
const JOBS = [
  "Madison School Bldg A",
  "Riverside Parking Structure",
  "Hilltop Medical Office",
  "Canal Street Canopy",
  "Airport Hangar 4",
  "Tempe Mixed Use",
  "Mesa Data Hall",
  "Stair Tower Retrofit",
  "Gateway Pedestrian Bridge",
];

/** Runs in the page: what is wrong on the screen as it stands. */
function measure() {
  const shown = el => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      r.width > 1 &&
      r.height > 1 &&
      s.visibility !== "hidden" &&
      s.display !== "none" &&
      Number(s.opacity) > 0.05
    );
  };
  const text = el =>
    (
      el.getAttribute("aria-label") ||
      el.innerText ||
      el.getAttribute("placeholder") ||
      el.tagName
    )
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 40);
  const luminance = rgb => {
    const [r, g, b] = rgb.map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // Any colour the browser can paint, read back as plain red, green, blue and alpha.
  const canvas = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  });
  const parse = colour => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = "#000";
    canvas.fillStyle = colour;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return { rgb: [r, g, b], a: a / 255 };
  };
  const backgroundOf = el => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c.a > 0) {
        layers.push(c);
        if (c.a >= 0.999) break;
      }
    }
    let base = [255, 255, 255];
    for (const layer of layers.reverse())
      base = base.map((b, i) =>
        Math.round(layer.rgb[i] * layer.a + b * (1 - layer.a))
      );
    return base;
  };

  const overflow =
    document.documentElement.scrollWidth - document.documentElement.clientWidth;
  const small = [],
    faint = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    const words = node.textContent.trim();
    const el = node.parentElement;
    if (!words || !el || el.closest("svg") || !shown(el)) continue;
    const style = getComputedStyle(el);
    const size = parseFloat(style.fontSize);
    if (size < 11.99) small.push(`${size}px "${words.slice(0, 30)}"`);
    if (el.closest("[disabled],[aria-disabled=true]")) continue;
    const ink = parse(style.color);
    const paper = backgroundOf(el);
    const seen = ink.rgb.map((v, i) =>
      Math.round(v * ink.a + paper[i] * (1 - ink.a))
    );
    const [a, b] = [luminance(seen), luminance(paper)];
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large =
      size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5) - 0.01)
      faint.push(`${ratio.toFixed(2)}:1 "${words.slice(0, 30)}"`);
  }
  const unlabeled = [
    ...document.querySelectorAll(
      "input:not([type=hidden]):not([type=file]),select,textarea"
    ),
  ]
    .filter(shown)
    .filter(
      el =>
        !el.getAttribute("aria-label") &&
        !el.getAttribute("aria-labelledby") &&
        !(
          el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        ) &&
        !el.closest("label")
    )
    .map(text);
  const unnamed = [...document.querySelectorAll("button,a[href],[role=button]")]
    .filter(shown)
    .filter(
      el =>
        !(el.textContent || "").trim() &&
        !el.getAttribute("aria-label") &&
        !el.getAttribute("aria-labelledby") &&
        !el.getAttribute("title") &&
        !el.closest("label") &&
        !(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`))
    )
    .map(el => el.outerHTML.slice(0, 120));
  const unique = list => [...new Set(list)];
  return {
    overflow,
    small: unique(small),
    faint: unique(faint),
    unlabeled: unique(unlabeled),
    unnamed: unique(unnamed),
  };
}

const run = await startLocalApp("ux");
await run.check(async ({ page, api, q, ok, origin }) => {
  const today = new Date().toISOString().slice(0, 10);
  for (const [n, name] of JOBS.entries())
    await api.projects.create.mutate({
      code: `26-${101 + n}`,
      name,
      startDate: today,
      template: "erection",
      sequenceCount: 6,
    });
  await q("UPDATE projects SET state='active'");
  const [{ id }] = await q("SELECT id FROM projects ORDER BY id LIMIT 1");
  await api.expenses.save.mutate({
    projectId: id,
    expenseCodeId: null,
    expenseDate: today,
    vendor: "Desert Inn Suites",
    amount: 280.45,
  });
  const [expense] = await q("SELECT id FROM expenses");
  const report = await api.expenseReports.save.mutate({
    title: "Site visit",
    periodStart: today,
    periodEnd: today,
    expenseIds: [expense.id],
  });
  const job = `/jobs/${id}`;
  const screens = [
    "/",
    "/field",
    "/jobs",
    "/my-work",
    "/agents",
    "/agents/tuning",
    "/agents/rules",
    "/lookahead",
    "/timesheet",
    "/crew",
    "/crew/roster",
    "/crew/lookahead",
    "/crew/certs",
    "/logs",
    "/expenses",
    "/expenses?tab=reports",
    `/expenses/reports/${report.id}`,
    "/approvals",
    "/approvals?tab=time",
    `${job}/risks`,
    "/reports",
    "/dashboards",
    "/resources",
    "/equipment",
    "/bids",
    "/notes",
    "/settings",
    "/admin/users",
    "/admin/billing",
    job,
    ...[
      "schedule",
      "lookahead",
      "tasks",
      "readiness",
      "board",
      "deliveries",
      "daily",
      "logs",
      "drawings",
      "model",
      "lifts",
      "safety",
      "safety/new-jha",
      "financials",
      "photos",
      "documents",
      "baselines",
      "team",
      "activity",
    ].map(tab => `${job}/${tab}`),
  ];
  ok(
    `a company with ${JOBS.length} jobs is in place; ${screens.length} screens to measure`
  );

  const passes = [
    { theme: "light", width: 375, height: 812 },
    { theme: "light", width: 1280, height: 900 },
    { theme: "dark", width: 1280, height: 900 },
  ];
  const findings = [];
  for (const pass of passes) {
    await api.prefs.update.mutate({
      patch: { appearance: { theme: pass.theme } },
    });
    await page.setViewportSize({ width: pass.width, height: pass.height });
    for (const url of screens) {
      await page
        .goto(origin + url, { waitUntil: "networkidle" })
        .catch(() => {});
      await page.waitForTimeout(400);
      const found = await page.evaluate(measure);
      const where = `${url.replace(String(id), ":id")} at ${pass.width}px, ${pass.theme}`;
      if (found.overflow > 1)
        findings.push(
          `${where}: the page scrolls sideways by ${found.overflow}px`
        );
      for (const [kind, label] of [
        ["small", "text under 12px"],
        ["faint", "low contrast"],
        ["unlabeled", "control with no label"],
        ["unnamed", "icon button with no name"],
      ])
        if (found[kind].length)
          findings.push(
            `${where}: ${label} (${found[kind].length}): ${found[kind].slice(0, 4).join(" | ")}`
          );
      if (evidence && (found.overflow > 1 || found.faint.length))
        await page.screenshot({
          path: path.join(
            evidence,
            `ux-${url.replace(/\W+/g, "_")}-${pass.width}-${pass.theme}.png`
          ),
        });
    }
    ok(
      `${screens.length} screens measured at ${pass.width}px in the ${pass.theme} theme`
    );
  }
  if (evidence)
    writeFileSync(
      path.join(evidence, "ux-findings.json"),
      JSON.stringify(findings, null, 2)
    );
  if (findings.length) console.log(`\n${findings.join("\n")}\n`);
  assert.equal(
    findings.length,
    0,
    `${findings.length} finding(s) against .ux-profile.md`
  );
  ok(
    "no sideways scroll, no text under 12px, no contrast failure, no unlabeled control, no unnamed icon button"
  );
});
