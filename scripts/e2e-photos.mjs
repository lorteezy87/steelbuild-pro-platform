/**
 * End-to-end check of photos on a daily report and the job's Photos tab, in a real browser against the built
 * app and a real MySQL.
 *
 *   new report: pick 8 photos at once -> one location for all, its own details on one -> Save attaches all 8
 *   -> the camera's time and position are kept -> 3 more on the saved report -> the job's Photos tab shows all
 *   11 -> filter by location, search a piece mark, edit one -> the printed report names the locations
 *   -> the screens fit a phone
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-photos.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;

/** The header a phone writes: taken 2026-12-18 14:05:09 -07:00 at 33.415, -111.78333. */
function exifSegment() {
  const T = 10,
    b = Buffer.alloc(260);
  const u16 = (o, n) => b.writeUInt16BE(n, T + o);
  const u32 = (o, n) => b.writeUInt32BE(n, T + o);
  const entry = (o, tag, type, count, value) => {
    u16(o, tag);
    u16(o + 2, type);
    u32(o + 4, count);
    if (typeof value === "string") b.write(value, T + o + 8, "latin1");
    else u32(o + 8, value);
  };
  b.writeUInt16BE(0xffe1, 0);
  b.writeUInt16BE(b.length - 2, 2);
  b.write("Exif", 4, "latin1");
  b.write("MM", T, "latin1");
  u16(2, 42);
  u32(4, 8);
  u16(8, 2);
  entry(10, 0x8769, 4, 1, 50);
  entry(22, 0x8825, 4, 1, 120);
  u16(50, 2);
  entry(52, 0x9003, 2, 20, 90);
  entry(64, 0x9011, 2, 7, 110);
  b.write("2026:12:18 14:05:09", T + 90, "latin1");
  b.write("-07:00", T + 110, "latin1");
  u16(120, 4);
  entry(122, 1, 2, 2, "N");
  entry(134, 2, 5, 3, 180);
  entry(146, 3, 2, 2, "W");
  entry(158, 4, 5, 3, 204);
  [33, 1, 24, 1, 5400, 100, 111, 1, 47, 1, 0, 1].forEach((n, i) =>
    u32(180 + i * 4, n)
  );
  return b;
}

// The panel that takes photos on a new report shows only when the assistant is set up. Nothing is sent to it.
const run = await startLocalApp("photos", {
  env: { ANTHROPIC_API_KEY: "stand-in", ASSISTANT_USER_IDS: "1" },
});
await run.check(async ({ page, q, ok, origin }) => {
  const shot = async name =>
    evidence &&
    page.screenshot({
      path: path.join(evidence, `${name}.png`),
      fullPage: true,
    });
  const fits = async what =>
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      ),
      false,
      `${what}: no sideways scroll at 375px`
    );
  await q(
    "INSERT INTO projects(id,workspaceId,code,name,state) VALUES(500,1,'26-006','CAMI','active')"
  );
  const jpeg = async (label, colour) => {
    const url = await page.evaluate(
      ([label, colour]) => {
        const c = document.createElement("canvas");
        c.width = 800;
        c.height = 600;
        const x = c.getContext("2d");
        x.fillStyle = colour;
        x.fillRect(0, 0, 800, 600);
        x.fillStyle = "#fff";
        x.font = "64px sans-serif";
        x.fillText(label, 60, 320);
        return c.toDataURL("image/jpeg", 0.8);
      },
      [label, colour]
    );
    const raw = Buffer.from(url.split(",")[1], "base64");
    return {
      name: `${label}.jpg`,
      mimeType: "image/jpeg",
      buffer: Buffer.concat([
        raw.subarray(0, 2),
        exifSegment(),
        raw.subarray(2),
      ]),
    };
  };
  const pick = async (names, colour) => {
    const out = [];
    for (const n of names) out.push(await jpeg(n, colour));
    return out;
  };

  // ---- A new report ----
  await page.goto(`${origin}/jobs/500/daily/new`);
  await page.getByText("Draft from notes").waitFor();
  await page.getByLabel("Add site photos for the draft").setInputFiles(
    await pick(
      [1, 2, 3, 4, 5, 6, 7, 8].map(n => `L2-${n}`),
      "#3d5a80"
    )
  );
  await page.getByRole("button", { name: "Remove L2-8.jpg" }).waitFor();
  await page.getByText(/8 of 50 photos.*reads the first 6/).waitFor();
  await page.getByLabel("Location for these photos").fill("Level 2, grid C/4");
  await page.getByRole("button", { name: "Details of L2-3.jpg" }).click();
  await page.getByLabel("Location", { exact: true }).fill("Level 2, grid D/5");
  await page.getByLabel("Piece mark or sheet").fill("B214");
  await page.getByLabel("What it shows").fill("Moment connection bolted");
  await shot("photos-1-new-report");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Report saved.").waitFor();
  const saved = () =>
    q(
      `SELECT d.name,d.photoLocation,d.photoRef,d.photoNote,d.latitude,d.longitude,
         UNIX_TIMESTAMP(d.takenAt) AS taken FROM documents d
       WHERE d.entityType='dailyReport' AND d.isDeleted=0 ORDER BY d.id`
    );
  let rows = await saved();
  assert.equal(rows.length, 8);
  assert.deepEqual(
    rows.map(r => r.photoLocation),
    rows.map((_, i) => (i === 2 ? "Level 2, grid D/5" : "Level 2, grid C/4"))
  );
  assert.equal(rows[2].photoRef, "B214");
  assert.equal(rows[2].photoNote, "Moment connection bolted");
  ok("8 photos picked at once are all attached, with their locations");
  assert.ok(Math.abs(rows[0].latitude - 33.415) < 1e-5);
  assert.ok(Math.abs(rows[0].longitude + 111.78333) < 1e-4);
  assert.equal(
    new Date(Number(rows[0].taken) * 1000).toISOString(),
    "2026-12-18T21:05:09.000Z"
  );
  ok("the camera's time and position are kept");

  // ---- More on the saved report ----
  await page.getByLabel("Location for these photos").fill("Roof");
  await page
    .getByLabel("Photos and attachments")
    .setInputFiles(await pick(["R-1", "R-2", "R-3"], "#7a4b2a"));
  await page.getByText("3 files added.").waitFor();
  await page.getByText("11 photos", { exact: true }).waitFor();
  rows = await saved();
  assert.equal(rows.filter(r => r.photoLocation === "Roof").length, 3);
  assert.ok(rows[10].latitude, "position survives the shrinking");
  await shot("photos-2-saved-report");
  ok("a saved report takes more photos, past any earlier limit");

  // ---- The job's Photos tab ----
  await page.goto(`${origin}/jobs/500/photos`);
  await page.getByText("11 photos", { exact: true }).waitFor();
  await page.waitForLoadState("networkidle");
  await shot("photos-3-job");
  await page.getByLabel("Search photos").fill("B214");
  await page.getByText("1 photo", { exact: true }).waitFor();
  await page.locator('[data-photo="L2-3.jpg"]').waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("combobox", { name: "Location", exact: true }).click();
  await page.getByRole("option", { name: "Roof" }).click();
  await page.getByText("3 photos", { exact: true }).waitFor();
  ok("photos are found by piece mark and by location");

  await page.getByRole("button", { name: "Edit details of R-1.jpg" }).click();
  await page.getByLabel("Piece mark or sheet").fill("E-401");
  await shot("photos-4-edit");
  await page.getByRole("button", { name: "Save details" }).click();
  await page.getByText("Photo details saved.").waitFor();
  assert.equal(
    (await saved()).find(r => r.name === "R-1.jpg").photoRef,
    "E-401"
  );
  await page.getByRole("button", { name: "Edit details of R-2.jpg" }).click();
  await page.getByRole("button", { name: "Remove photo" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove photo" })
    .click();
  await page.getByText("2 photos", { exact: true }).waitFor();
  ok("details are changed and a photo is removed, after a confirmation");

  // Added straight to the job, on no report.
  await page
    .getByLabel("Photos", { exact: true })
    .setInputFiles(await pick(["Gate"], "#44614a"));
  await page.getByText("1 file added.").waitFor();
  const [gate] = await q(
    "SELECT entityType FROM documents WHERE name='Gate.jpg'"
  );
  assert.equal(gate.entityType, null);
  ok("a photo is added to the job without a report");

  const [{ id: reportId }] = await q("SELECT id FROM daily_reports");
  await page.goto(`${origin}/print/daily/${reportId}`);
  await page.getByText("Level 2, grid D/5").waitFor();
  await page.getByText("B214 · Moment connection bolted").waitFor();
  ok("the printed report names each photo's location and piece");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${origin}/jobs/500/photos`);
  await page.getByText("11 photos", { exact: true }).waitFor();
  await fits("Photos tab");
  await page.screenshot(
    evidence ? { path: path.join(evidence, "photos-5-phone.png") } : {}
  );
  await page.goto(`${origin}/jobs/500/daily/${reportId}`);
  await page.getByText("10 photos", { exact: true }).waitFor();
  await fits("Saved report");
  ok("the screens fit a phone");
});
