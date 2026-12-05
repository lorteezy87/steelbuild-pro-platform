/**
 * End-to-end check of three small behaviours a person relies on without thinking, in a real browser
 * against the built app:
 *
 *   hints          an icon button in the schedule shows its hint on hover and on keyboard focus, as a
 *                  real tooltip (not the browser's own, which never shows for the keyboard)
 *   unsaved work   leaving a lift plan with unsaved changes asks first in the app's own dialog, for the
 *                  browser's Back button and for a link in the app; "Cancel" keeps the changes
 *   phone taps     schedule row tick boxes have a 44px tap area on a phone
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-guards.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { startLocalApp } from "./e2e-lib.mjs";

const run = await startLocalApp("guards");
await run.check(async ({ page, api, q, ok, origin }) => {
  const today = new Date().toISOString().slice(0, 10);
  await api.projects.create.mutate({
    code: "26-501",
    name: "Guards Check",
    startDate: today,
    template: "erection",
    sequenceCount: 2,
  });
  await q("UPDATE projects SET state='active'");
  const [{ id: jobId }] = await q("SELECT id FROM projects LIMIT 1");
  const job = `${origin}/jobs/${jobId}`;

  // ---- Hints ----
  await page.goto(`${job}/schedule`);
  const details = page
    .getByRole("button", { name: /^Open .* details$/ })
    .first();
  await details.waitFor();
  assert.equal(await details.getAttribute("title"), null);
  await details.hover();
  const hint = page.locator("[data-hint-layer]");
  await hint.waitFor();
  assert.equal((await hint.innerText()).trim(), "Open task details");
  assert.equal(await hint.getAttribute("role"), "tooltip");
  await page.mouse.move(2, 2);
  await hint.waitFor({ state: "detached" });
  ok(
    "an icon button in a schedule row shows its hint on hover, and it goes when the pointer leaves"
  );

  // Keyboard: tab to a toolbar button that carries a hint.
  const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts" });
  await shortcuts.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await hint.waitFor();
  assert.equal((await hint.innerText()).trim(), "Keyboard shortcuts");
  await page.keyboard.press("Escape");
  await hint.waitFor({ state: "detached" });
  ok("the same hint shows on keyboard focus and closes on Escape");

  // Anything that still carries a plain title is taken over when the pointer reaches it.
  const titled = page.locator("main [title]").first();
  await titled.waitFor();
  const words = await titled.getAttribute("title");
  await titled.hover();
  await hint.waitFor();
  assert.equal((await hint.innerText()).trim(), words);
  assert.equal(
    await page.evaluate(
      text =>
        [...document.querySelectorAll("[data-hint]")]
          .find(el => el.getAttribute("data-hint") === text)
          ?.hasAttribute("title"),
      words
    ),
    false,
    "the browser's own tooltip would still show"
  );
  await page.mouse.move(2, 2);
  ok(
    "an element with a plain title gets the app's hint instead of the browser's tooltip"
  );

  // ---- Unsaved lift plan ----
  const plan = await api.lifts.create.mutate({
    projectId: jobId,
    name: "Pick 1",
  });
  await page.goto(`${job}/lifts`);
  await page
    .getByRole("link", { name: /Pick 1/ })
    .first()
    .click();
  await page.waitForURL(new RegExp(`/lifts/${plan.id}$`));
  const name = page.getByLabel("Plan name");
  await name.waitFor();
  await name.fill("Pick 1 revised");
  const nativeDialogs = [];
  page.on("dialog", d => {
    nativeDialogs.push(d.message());
    void d.dismiss();
  });

  await page.goBack();
  const ask = page.getByRole("alertdialog");
  await ask.getByText("Leave this lift plan without saving?").waitFor();
  assert.match(page.url(), new RegExp(`/lifts/${plan.id}$`));
  await ask.getByRole("button", { name: "Cancel" }).click();
  await ask.waitFor({ state: "detached" });
  assert.equal(await name.inputValue(), "Pick 1 revised");
  assert.match(page.url(), new RegExp(`/lifts/${plan.id}$`));
  ok(
    "the browser's Back button asks in the app's dialog; Cancel stays on the plan with the changes intact"
  );

  // A link inside the app asks the same question.
  await page
    .getByRole("link", { name: "Overview", exact: true })
    .first()
    .click();
  await ask.getByText("Leave this lift plan without saving?").waitFor();
  await ask.getByRole("button", { name: "Cancel" }).click();
  await ask.waitFor({ state: "detached" });
  assert.match(page.url(), new RegExp(`/lifts/${plan.id}$`));
  ok("a link inside the app asks the same question and Cancel stays put");

  await page.goBack();
  await ask.getByRole("button", { name: "Leave without saving" }).click();
  await page.waitForURL(
    url => !new RegExp(`/lifts/${plan.id}$`).test(url.pathname)
  );
  assert.equal(
    (await q("SELECT name FROM lift_plans WHERE id=?", [plan.id]))[0].name,
    "Pick 1",
    "the unsaved name was stored"
  );
  assert.deepEqual(nativeDialogs, [], "the browser's own box appeared");
  ok(
    "Leave without saving goes back, the unsaved change is not stored, and the browser's own box never appears"
  );

  // ---- Phone tap areas ----
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${job}/schedule`);
  const box = page.getByRole("checkbox", { name: /^Select / }).first();
  await box.waitFor();
  const area = await box.evaluate(input => {
    const after = getComputedStyle(input.closest("label"), "::after");
    return { width: parseFloat(after.width), height: parseFloat(after.height) };
  });
  assert.ok(
    area.width >= 44 && area.height >= 44,
    `tap area is ${area.width}x${area.height}`
  );
  // A tap just outside the drawn box, inside the 44px area, ticks it.
  const rect = await box.boundingBox();
  await page.mouse.click(rect.x + rect.width / 2, rect.y - 8);
  assert.equal(await box.isChecked(), true);
  ok(
    "a schedule row tick box has a 44px tap area on a phone, and a tap beside the box ticks it"
  );
});
