/**
 * Turns a test run into a short page a reader can check: how many tests ran, how many of them ran
 * against a real MySQL server, and how much of the code they exercised.
 *
 *   pnpm test --coverage --reporter=default --reporter=json --outputFile=test-results.json
 *   node scripts/ci-evidence.mjs            # prints the page; in GitHub Actions also adds it to the run summary
 *
 * Reads test-results.json and coverage/coverage-summary.json from the repository root.
 */
import { appendFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => JSON.parse(readFileSync(path.join(root, file), "utf8"));

/** Test files that only run when a MySQL server is given: they name the setting that provides one. */
function gatedFiles(dir, found = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name.startsWith("."))
      continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) gatedFiles(full, found);
    else if (
      /\.(test|spec)\.tsx?$/.test(name) &&
      readFileSync(full, "utf8").includes("POSTING_TEST_MYSQL")
    )
      found.push(path.resolve(full));
  }
  return found;
}

export function summarize(results, coverage, gated) {
  const gatedSet = new Set(gated.map(file => path.resolve(file)));
  const count = { passed: 0, failed: 0, skipped: 0 };
  const mysql = { files: 0, passed: 0, failed: 0, skipped: 0 };
  for (const file of results.testResults ?? []) {
    const isGated = gatedSet.has(path.resolve(file.name));
    if (isGated) mysql.files++;
    for (const test of file.assertionResults ?? []) {
      const state =
        test.status === "passed"
          ? "passed"
          : test.status === "failed"
            ? "failed"
            : "skipped";
      count[state]++;
      if (isGated) mysql[state]++;
    }
  }
  const pct = key =>
    coverage?.total?.[key] ? `${coverage.total[key].pct.toFixed(1)}%` : "n/a";
  const lines = [
    "## Test evidence",
    "",
    `| | Passed | Failed | Skipped |`,
    `| --- | ---: | ---: | ---: |`,
    `| All tests (${results.numTotalTestSuites ?? (results.testResults ?? []).length} files) | ${count.passed} | ${count.failed} | ${count.skipped} |`,
    `| Of those, tests that need a real MySQL server (${mysql.files} files) | ${mysql.passed} | ${mysql.failed} | ${mysql.skipped} |`,
    "",
    mysql.passed
      ? "The MySQL tests ran in this job against a MySQL 8 server started for it."
      : "No MySQL server was given to this run, so the MySQL tests were skipped.",
    "",
    "## Coverage of the app's own code",
    "",
    `| Lines | Statements | Functions | Branches |`,
    `| ---: | ---: | ---: | ---: |`,
    `| ${pct("lines")} | ${pct("statements")} | ${pct("functions")} | ${pct("branches")} |`,
    "",
    "Server, shared and client source, without tests, type files and the generated UI kit. The full per-file report is in this run's `test-evidence` download.",
    "",
  ];
  return { text: lines.join("\n"), count, mysql };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let coverage = null;
  try {
    coverage = read("coverage/coverage-summary.json");
  } catch {
    /* a run without --coverage still gets its test counts */
  }
  const { text, count } = summarize(
    read("test-results.json"),
    coverage,
    gatedFiles(root)
  );
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (count.failed) process.exitCode = 1;
}
