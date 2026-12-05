/**
 * Nightly check of the deployed system, as a visitor who has not signed in. Read-only: it creates nothing,
 * signs in as nobody and submits no form. It answers "is what is running tonight still put together right?"
 * for the things a deploy, a DNS change, an expired certificate or a changed setting can break.
 *
 *   front door     pages answer over valid HTTPS, www goes to the bare name, robots and sitemap are right,
 *                  every page in the sitemap opens, sign-in hands off to the sign-in provider
 *   workspace      ready (database, files, backups), closed to search engines, closed to visitors,
 *                  sign-in hands off to the provider and comes back to this workspace
 *   in a browser   the front door fits a phone, the workspace's app loads and runs without script errors
 *                  or missing files
 *   speed          how long the server took to answer and how long each page took to load, measured
 *                  from GitHub's machine, held to the limits in SPEED below. The numbers are printed
 *                  and saved as speed.json in the evidence, so a slow drift shows up night over night.
 *
 * It does NOT sign in, so it does not open jobs, drawings or billing on the live system. Those are covered
 * on every change by the e2e-*.mjs checks against a fresh copy of the app.
 *
 *   node scripts/nightly-live.mjs [evidence-dir]
 *   NIGHTLY_SITE=https://steelbuild-pro.com  NIGHTLY_WORKSPACE=https://fmsteel-rehearsal.steelbuild-pro.com
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const SITE = (process.env.NIGHTLY_SITE || "https://steelbuild-pro.com").replace(
  /\/+$/,
  ""
);
const WORKSPACE = (
  process.env.NIGHTLY_WORKSPACE ||
  "https://fmsteel-rehearsal.steelbuild-pro.com"
).replace(/\/+$/, "");
const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (evidence) mkdirSync(evidence, { recursive: true });

/**
 * Speed limits in milliseconds, as seen from the machine running this check (a data centre, not a
 * jobsite phone). Loose enough to ride out an ordinary slow night; a miss means something changed.
 */
const SPEED = {
  readyAnswerMs: 2000,
  frontDoorFirstByteMs: 1500,
  frontDoorLoadedMs: 4000,
  workspaceFirstByteMs: 1500,
  workspaceDrawnMs: 6000,
};
const speed = {};
const failures = [];
let passed = 0;
/** Every check runs even when an earlier one fails, so one night's report lists everything that is wrong. */
async function check(label, body) {
  try {
    await body();
    passed++;
    console.log(`ok    ${label}`);
  } catch (error) {
    failures.push(label);
    console.log(
      `FAIL  ${label}\n      ${String(error?.message ?? error).split("\n")[0]}`
    );
  }
}
/** One request, certificate checked, redirects reported rather than followed. Retries a dropped connection. */
async function get(url, init = {}) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(25000),
        ...init,
      });
      // A deploy switching over answers 502/503 for a moment.
      if (res.status >= 502 && res.status <= 504 && attempt < 2) {
        await new Promise(r => setTimeout(r, 20000));
        continue;
      }
      return {
        status: res.status,
        headers: res.headers,
        text: await res.text(),
      };
    } catch (error) {
      last = error;
      await new Promise(r => setTimeout(r, 5000));
    }
  }
  throw new Error(
    `no answer from ${url}: ${last?.cause?.code ?? last?.message}`
  );
}
const host = url => new URL(url).host;

// ---- Front door ----
let sitemapPages = [];
await check(
  "front door answers with its title, canonical address and search description",
  async () => {
    const res = await get(`${SITE}/`);
    assert.equal(res.status, 200);
    assert.match(res.text, /<title>[^<]{10,}<\/title>/);
    assert.ok(
      res.text.includes(`<link rel="canonical" href="${SITE}/"`),
      "canonical address is missing or names another host"
    );
    assert.match(res.text, /application\/ld\+json/);
    assert.match(
      res.headers.get("strict-transport-security") ?? "",
      /max-age=\d{7,}/
    );
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      res.headers.get("content-security-policy") ?? "",
      /default-src 'none'/
    );
  }
);
await check("www goes to the bare name, keeping the page", async () => {
  const www = SITE.replace("://", "://www.");
  const res = await get(`${www}/crane-lift-plans`);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), `${SITE}/crane-lift-plans`);
});
await check(
  "robots.txt points to the sitemap and keeps sign-in out of search",
  async () => {
    const res = await get(`${SITE}/robots.txt`);
    assert.equal(res.status, 200);
    assert.ok(res.text.includes(`Sitemap: ${SITE}/sitemap.xml`));
    assert.match(res.text, /Disallow: \/signin/);
  }
);
await check("sitemap lists the front door and the feature pages", async () => {
  const res = await get(`${SITE}/sitemap.xml`);
  assert.equal(res.status, 200);
  sitemapPages = [...res.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(
    sitemapPages.length >= 6,
    `only ${sitemapPages.length} pages listed`
  );
  for (const page of sitemapPages)
    assert.equal(host(page), host(SITE), `${page} is on another host`);
});
await check(
  "every page in the sitemap opens and names itself as canonical",
  async () => {
    for (const page of sitemapPages) {
      const res = await get(page);
      assert.equal(res.status, 200, `${page} answered ${res.status}`);
      assert.ok(
        res.text.includes(`<link rel="canonical" href="${page}"`),
        `${page} does not name itself as canonical`
      );
    }
  }
);
await check("signup page and the three legal documents open", async () => {
  for (const p of ["/signup", "/legal/terms", "/legal/privacy", "/legal/dpa"]) {
    const res = await get(`${SITE}${p}`);
    assert.equal(res.status, 200, `${p} answered ${res.status}`);
  }
});
let provider = null;
await check(
  "front-door sign-in hands off to the sign-in provider and comes back here",
  async () => {
    const res = await get(`${SITE}/signin`);
    assert.equal(res.status, 302);
    const to = new URL(res.headers.get("location"));
    assert.equal(to.protocol, "https:");
    assert.notEqual(to.host, host(SITE));
    assert.equal(
      to.searchParams.get("redirect_uri"),
      `${SITE}/api/oidc/callback`
    );
    assert.equal(to.searchParams.get("code_challenge_method"), "S256");
    assert.ok(to.searchParams.get("state") && to.searchParams.get("nonce"));
    provider = to.origin;
  }
);
await check(
  "payment notices without a valid signature are refused",
  async () => {
    const res = await get(`${SITE}/api/billing/stripe/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 400);
  }
);

// ---- Workspace ----
await check("workspace reports ready, with backups healthy", async () => {
  // Best of three, so one slow hop on the way does not count against the server.
  const tries = [];
  let res;
  for (let n = 0; n < 3; n++) {
    const from = performance.now();
    res = await get(`${WORKSPACE}/api/ready`);
    tries.push(Math.round(performance.now() - from));
  }
  speed.readyAnswerMs = Math.min(...tries);
  assert.equal(res.status, 200);
  const body = JSON.parse(res.text);
  assert.equal(body.status, "ok");
  assert.ok(
    !["failed", "stale", "off"].includes(body.backup),
    `off-site backup is ${body.backup}`
  );
});
await check("workspace is closed to search engines", async () => {
  const res = await get(`${WORKSPACE}/robots.txt`);
  assert.equal(res.status, 200);
  assert.match(res.text, /User-agent: \*\s+Disallow: \/\s*$/m);
});
await check(
  "workspace refuses data requests from a visitor who has not signed in",
  async () => {
    for (const call of ["projects.list", "billing.status", "auth.me"]) {
      const res = await get(`${WORKSPACE}/api/trpc/${call}`);
      if (call === "auth.me") {
        // Answers, but with nobody.
        assert.equal(res.status, 200);
        assert.ok(!/"email"\s*:\s*"/.test(res.text), "auth.me named a person");
      } else assert.equal(res.status, 401, `${call} answered ${res.status}`);
    }
  }
);
await check(
  "workspace sign-in hands off to the same provider and comes back to this workspace",
  async () => {
    const res = await get(`${WORKSPACE}/api/auth/login`);
    assert.equal(res.status, 302);
    const to = new URL(res.headers.get("location"));
    if (provider) assert.equal(to.origin, provider);
    assert.equal(
      to.searchParams.get("redirect_uri"),
      `${WORKSPACE}/api/oidc/callback`
    );
    assert.equal(to.searchParams.get("code_challenge_method"), "S256");
    const cookie = res.headers.get("set-cookie") ?? "";
    assert.match(cookie, /__Host-oidc_tx=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
  }
);
await check("the sign-in provider is answering", async () => {
  assert.ok(provider, "the provider address was not learned above");
  const res = await get(`${provider}/.well-known/openid-configuration`);
  assert.equal(res.status, 200);
  assert.equal(new URL(JSON.parse(res.text).issuer).origin, provider);
});
await check("workspace sends its security headers", async () => {
  const res = await get(`${WORKSPACE}/`);
  assert.equal(res.status, 200);
  assert.match(
    res.headers.get("strict-transport-security") ?? "",
    /max-age=\d{7,}/
  );
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    res.headers.get("content-security-policy") ??
      res.headers.get("content-security-policy-report-only"),
    "no content security policy"
  );
});

// ---- In a browser ----
const browser = await chromium.launch({
  channel: process.env.E2E_BROWSER_CHANNEL || undefined,
  headless: true,
});
// Only for a dry run from a machine whose outbound proxy re-signs HTTPS. Never set in the nightly workflow:
// certificates are checked by every request above either way.
const lax = process.env.NIGHTLY_BEHIND_PROXY === "1";
/** What the browser measured for the page it has just loaded, from the start of the navigation. */
const pageSpeed = (page, name) =>
  page.evaluate(name => {
    const nav = performance.getEntriesByType("navigation")[0];
    return {
      [`${name}FirstByteMs`]: Math.round(nav.responseStart),
      [`${name}LoadedMs`]: Math.round(nav.loadEventEnd || performance.now()),
    };
  }, name);
const open = async viewport => {
  const context = await browser.newContext({
    viewport,
    ignoreHTTPSErrors: lax,
  });
  const page = await context.newPage();
  const errors = [],
    missing = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => {
    if (
      r.status() >= 400 &&
      new URL(r.url()).pathname.match(/\.(js|css|woff2?|wasm|png|svg|webp)$/)
    )
      missing.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  return { context, page, errors, missing };
};
await check(
  "front door fits a phone: no sideways scroll, signup link present",
  async () => {
    const { context, page, errors, missing } = await open({
      width: 390,
      height: 844,
    });
    try {
      await page.goto(`${SITE}/`, { waitUntil: "load", timeout: 45000 });
      Object.assign(speed, await pageSpeed(page, "frontDoor"));
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      if (evidence)
        await page.screenshot({
          path: path.join(evidence, "front-door-phone.png"),
        });
      assert.ok(overflow <= 1, `page is ${overflow}px wider than the phone`);
      assert.ok(
        (await page.locator('a[href="/signup"], a[href="/signin"]').count()) >
          0,
        "no signup or sign-in link"
      );
      assert.deepEqual(missing, []);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
);
await check(
  "workspace app loads in a browser with no script errors or missing files",
  async () => {
    const { context, page, errors, missing } = await open({
      width: 1440,
      height: 900,
    });
    try {
      await page.goto(`${WORKSPACE}/`, { waitUntil: "load", timeout: 45000 });
      // The app has started when it has drawn something into its root, or has sent the visitor to sign in.
      await page
        .waitForFunction(
          () =>
            location.host !== new URL(document.baseURI).host ||
            (document.querySelector("#root")?.childElementCount ?? 0) > 0,
          undefined,
          { timeout: 30000 }
        )
        .catch(() => {});
      speed.workspaceFirstByteMs = (await pageSpeed(page, "x")).xFirstByteMs;
      // "Drawn": the app has put its first screen up, counted from the start of the navigation.
      speed.workspaceDrawnMs = await page.evaluate(() =>
        Math.round(performance.now())
      );
      if (evidence)
        await page.screenshot({
          path: path.join(evidence, "workspace-signed-out.png"),
        });
      const onProvider = provider && page.url().startsWith(provider);
      if (!onProvider)
        assert.ok(
          (await page.locator("#root > *").count()) > 0,
          "the app drew nothing"
        );
      assert.deepEqual(missing, []);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
);
await browser.close();

// ---- Speed ----
if (evidence)
  writeFileSync(
    path.join(evidence, "speed.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        site: SITE,
        workspace: WORKSPACE,
        limits: SPEED,
        measured: speed,
      },
      null,
      2
    )
  );
console.log("\nspeed, ms (limit):");
for (const [key, limit] of Object.entries(SPEED))
  console.log(
    `  ${key.padEnd(22)} ${String(speed[key] ?? "not measured").padStart(6)}  (${limit})`
  );
await check(
  "the server and both pages answer within their speed limits",
  async () => {
    const slow = Object.entries(SPEED)
      .filter(([key, limit]) => !(speed[key] <= limit))
      .map(
        ([key, limit]) =>
          `${key} ${speed[key] ?? "not measured"} ms, limit ${limit}`
      );
    assert.deepEqual(slow, []);
  }
);

console.log(
  `\n${passed} passed, ${failures.length} failed  (${SITE}, ${WORKSPACE})`
);
if (failures.length) {
  console.log(failures.map(f => `  - ${f}`).join("\n"));
  process.exit(1);
}
