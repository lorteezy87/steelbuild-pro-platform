/**
 * Bundle-size limits. Fails the build when what the browser has to download grows past a limit, so a
 * heavy import is caught in the change that added it, not by a foreman on a weak signal.
 *
 * Sizes are gzip, which is about what travels. Three things are limited:
 *   first load   everything index.html asks for before any screen: the entry script, the libraries it
 *                preloads, and the stylesheet. Every visit to every screen pays this.
 *   one screen   the largest script that is not on the heavy list. Screens load on demand.
 *   heavy list   files that are large on purpose and load only when their feature is opened (the IFC
 *                reader, Excel writer, PDF and 3D libraries). Each has its own limit.
 *
 * The limits live in bundle-limits.json with about 15% room over the size when they were set. When a
 * limit trips: find what grew (the table below names the file), then either load it on demand, drop
 * it, or raise the limit on purpose in the same change with the reason in the commit.
 *
 *   pnpm build && node scripts/check-bundle-size.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

const dist = path.resolve(process.argv[2] ?? "dist/public");
const limits = JSON.parse(
  readFileSync(new URL("./bundle-limits.json", import.meta.url), "utf8")
);
const kb = bytes => Math.round(bytes / 102.4) / 10;
const gz = file => gzipSync(readFileSync(path.join(dist, file))).length;
/** index-CuPeV0jH.js -> index.js: the name without the build's fingerprint. */
const plain = file =>
  path.basename(file).replace(/-[A-Za-z0-9_-]{8}(\.[a-z0-9.]+)$/, "$1");

const html = readFileSync(path.join(dist, "index.html"), "utf8");
const first = [
  ...html.matchAll(
    /<(?:script|link)\b[^>]*?(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g
  ),
].map(m => m[1]);
if (!first.some(f => f.endsWith(".js")))
  throw new Error(`no entry script found in ${dist}/index.html`);

const failures = [];
const rows = [];
const judge = (what, size, limit) => {
  const over = size > limit;
  rows.push([what, `${kb(size)} KB`, `${kb(limit)} KB`, over ? "OVER" : "ok"]);
  if (over)
    failures.push(`${what}: ${kb(size)} KB is over the ${kb(limit)} KB limit`);
};

const firstJs = first
  .filter(f => f.endsWith(".js"))
  .reduce((n, f) => n + gz(f), 0);
const firstCss = first
  .filter(f => f.endsWith(".css"))
  .reduce((n, f) => n + gz(f), 0);
judge("first load, scripts", firstJs, limits.firstLoadScriptsKb * 1024);
judge("first load, styles", firstCss, limits.firstLoadStylesKb * 1024);

const assets = readdirSync(path.join(dist, "assets")).filter(f =>
  f.endsWith(".js")
);
const firstSet = new Set(first.map(f => path.basename(f)));
const seenHeavy = new Set();
let largest = { file: "", size: 0 };
for (const file of assets) {
  if (firstSet.has(file)) continue;
  const size = gz(path.join("assets", file));
  const heavy = limits.heavyKb[plain(file)];
  if (heavy !== undefined) {
    seenHeavy.add(plain(file));
    judge(`on demand: ${plain(file)}`, size, heavy * 1024);
  } else if (size > largest.size) largest = { file: plain(file), size };
}
judge(
  `largest other script (${largest.file})`,
  largest.size,
  limits.anyOtherScriptKb * 1024
);
// A heavy file that no longer exists is a stale entry: say so, so the list stays true.
for (const name of Object.keys(limits.heavyKb))
  if (!seenHeavy.has(name))
    failures.push(
      `${name} is on the heavy list in bundle-limits.json but is no longer built: remove it`
    );

const width = Math.max(...rows.map(r => r[0].length));
for (const [what, size, limit, verdict] of rows)
  console.log(
    `${what.padEnd(width)}  ${size.padStart(10)}  limit ${limit.padStart(10)}  ${verdict}`
  );
if (failures.length) {
  console.error(
    `\nBundle size: ${failures.length} problem(s)\n  - ${failures.join("\n  - ")}`
  );
  process.exit(1);
}
console.log("\nBundle size is within its limits.");
