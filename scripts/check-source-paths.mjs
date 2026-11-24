import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs"];
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else files.push(p);
  }
}
for (const dir of ["client/src", "server", "shared"])
  walk(path.join(root, dir));
const errors = [];
const modules = new Map();
for (const file of files.filter(f => extensions.includes(path.extname(f)))) {
  const key = file.slice(0, -path.extname(file).length).toLowerCase();
  if (modules.has(key))
    errors.push(
      `Ambiguous module names: ${path.relative(root, modules.get(key))} and ${path.relative(root, file)}`
    );
  modules.set(key, file);
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(
    /(?:from\s*|import\s*\(\s*|import\s*)["'](\.[^"']+)["']/g
  )) {
    const spec = match[1].split("?")[0];
    const base = path.resolve(path.dirname(file), spec);
    const candidates = [
      base,
      ...extensions.map(ext => base + ext),
      ...extensions.map(ext => path.join(base, "index" + ext)),
    ];
    const found = candidates.find(f => existsSync(f) && statSync(f).isFile());
    if (!found) continue; // Other asset/plugin imports are checked by Vite/TypeScript.
    let current = root;
    for (const segment of path.relative(root, found).split(path.sep)) {
      if (!readdirSync(current).includes(segment)) {
        errors.push(
          `Import casing mismatch: ${path.relative(root, file)} -> ${spec}`
        );
        break;
      }
      current = path.join(current, segment);
    }
  }
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else console.log(`Source path check passed (${files.length} files).`);
