/**
 * End-to-end check of the Microsoft 365 link, in a real browser against the built app and a real MySQL.
 * Microsoft itself is a stand-in on this machine (sign-in, OneDrive, Outlook mail and calendar), so the
 * check proves this app's side: what it asks for, what it stores, and what it never does.
 *
 *   connect from Settings -> the code comes back and is used once -> copy a OneDrive file into a job folder
 *   -> file an Outlook email with its attachment -> put a job on the Outlook calendar -> disconnect takes
 *   the calendar entries down -> nothing was ever sent, changed or deleted in mail or files
 *
 *   pnpm build
 *   POSTING_TEST_MYSQL=mysql://root@127.0.0.1:33079 node scripts/e2e-microsoft.mjs [evidence-dir]
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import path from "node:path";
import { startLocalApp } from "./e2e-lib.mjs";

const evidence = process.argv[2] ? path.resolve(process.argv[2]) : null;

// ---- the stand-in for Microsoft ----
const seen = []; // every Graph request: "METHOD /path"
const signIns = []; // what the app asked for at sign-in
const tokenBodies = [];
const calendars = [];
const events = new Map();
let nextId = 1;
const FILE = Buffer.from("%PDF-1.4 stand-in erection plan\n");
const EML = Buffer.from(
  "From: Dana Fabricator <dana@fab.example>\r\nSubject: Load 3 ship date\r\n\r\nShips Tuesday.\r\n"
);
const ATTACHMENT = Buffer.from("bill of lading stand-in");
const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = req =>
  new Promise(resolve => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
  });
const standIn = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/authorize") {
    signIns.push(Object.fromEntries(url.searchParams));
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", "stand-in-code-0001");
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/token") {
    const body = new URLSearchParams(await readBody(req));
    tokenBodies.push(Object.fromEntries(body));
    return json(res, 200, {
      access_token: "stand-in-access",
      refresh_token: "stand-in-refresh",
      expires_in: 3600,
    });
  }
  if (!url.pathname.startsWith("/graph/v1.0")) return json(res, 404, {});
  const p = url.pathname.slice("/graph/v1.0".length);
  seen.push(`${req.method} ${p}`);
  if (req.headers.authorization !== "Bearer stand-in-access")
    return json(res, 401, { error: { code: "InvalidAuthenticationToken" } });
  const body = ["POST", "PATCH"].includes(req.method)
    ? JSON.parse((await readBody(req)) || "{}")
    : null;
  if (p === "/me") return json(res, 200, { mail: "pm@erector.example" });
  if (p === "/me/drive/root/children")
    return json(res, 200, {
      value: [
        { id: "FOLDER1", name: "Job files", folder: { childCount: 1 } },
        { id: "BIG1", name: "Model.ifc", size: 90 * 1024 * 1024, file: {} },
      ],
    });
  if (p === "/me/drive/items/FOLDER1/children")
    return json(res, 200, {
      value: [
        { id: "FILE1", name: "Erection plan.pdf", size: FILE.length, file: {} },
      ],
    });
  if (p === "/me/drive/items/FILE1")
    return json(res, 200, {
      id: "FILE1",
      name: "Erection plan.pdf",
      size: FILE.length,
      file: { mimeType: "application/pdf" },
    });
  if (p === "/me/drive/items/FILE1/content") {
    res.writeHead(200, { "Content-Type": "application/pdf" });
    return res.end(FILE);
  }
  const message = {
    id: "MSG1",
    subject: "Load 3 ship date",
    from: {
      emailAddress: { name: "Dana Fabricator", address: "dana@fab.example" },
    },
    receivedDateTime: "2026-12-01T15:00:00Z",
    hasAttachments: true,
  };
  if (p === "/me/messages") return json(res, 200, { value: [message] });
  if (p === "/me/messages/MSG1") return json(res, 200, message);
  if (p === "/me/messages/MSG1/$value") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end(EML);
  }
  const attachment = {
    "@odata.type": "#microsoft.graph.fileAttachment",
    id: "ATT1",
    name: "BOL 3.txt",
    size: ATTACHMENT.length,
    contentType: "text/plain",
    isInline: false,
  };
  if (p === "/me/messages/MSG1/attachments")
    return json(res, 200, { value: [attachment] });
  if (p === "/me/messages/MSG1/attachments/ATT1")
    return json(res, 200, {
      ...attachment,
      contentBytes: ATTACHMENT.toString("base64"),
    });
  if (p === "/me/calendars" && req.method === "GET")
    return json(res, 200, { value: calendars });
  if (p === "/me/calendars" && req.method === "POST") {
    const made = { id: `CAL${nextId++}`, name: body.name };
    calendars.push(made);
    return json(res, 201, made);
  }
  const inCalendar = p.match(/^\/me\/calendars\/([^/]+)\/events$/);
  if (inCalendar && req.method === "POST") {
    const id = `EV${nextId++}`;
    events.set(id, { ...body, calendar: inCalendar[1] });
    return json(res, 201, { id });
  }
  const one = p.match(/^\/me\/events\/([^/]+)$/);
  if (one && req.method === "PATCH") {
    events.set(one[1], { ...events.get(one[1]), ...body });
    return json(res, 200, { id: one[1] });
  }
  if (one && req.method === "DELETE") {
    events.delete(one[1]);
    res.writeHead(204);
    return res.end();
  }
  json(res, 404, { error: { code: "itemNotFound" } });
});
await new Promise(resolve => standIn.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${standIn.address().port}`;

const run = await startLocalApp("microsoft", {
  env: origin => ({
    MICROSOFT_CLIENT_ID: "stand-in-client",
    MICROSOFT_CLIENT_SECRET: "stand-in-secret",
    MICROSOFT_REDIRECT_URI: `${origin}/api/integrations/microsoft/callback`,
    MICROSOFT_TEST_BASE: base,
  }),
});
try {
  await run.check(async ({ page, api, q, ok, origin, work }) => {
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await api.projects.create.mutate({
      code: "26-501",
      name: "Link Check",
      startDate: today,
      template: "erection",
      sequenceCount: 1,
    });
    await q("UPDATE projects SET state='active'");
    const [{ id: jobId }] = await q("SELECT id FROM projects LIMIT 1");
    await api.deliveries.upsert.mutate({
      projectId: jobId,
      loadNumber: "3",
      description: "Level 2 beams",
      needDate: soon,
    });
    const shot = async name =>
      evidence &&
      page.screenshot({ path: path.join(evidence, `microsoft-${name}.png`) });

    // Before connecting, the Documents tab offers Microsoft 365 and says a sign-in comes first.
    await page.goto(`${origin}/jobs/${jobId}/documents`);
    await page.getByRole("button", { name: "Add from Microsoft 365" }).click();
    await page.getByText("takes you to Microsoft to sign in first").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(seen.length, 0);
    ok("nothing is read from Microsoft before the person connects");

    // Connect from Settings. The stand-in approves and sends the browser back with a code.
    await page.goto(`${origin}/settings`);
    await page
      .getByRole("button", { name: "Connect to Microsoft 365" })
      .click();
    await page.getByText("Connected as pm@erector.example.").first().waitFor();
    assert.equal(
      new URL(page.url()).search,
      "",
      "the code is out of the address bar"
    );
    assert.equal(signIns.length, 1);
    const asked = signIns[0];
    assert.equal(asked.client_id, "stand-in-client");
    assert.equal(asked.code_challenge_method, "S256");
    assert.ok(asked.code_challenge.length >= 43);
    assert.deepEqual(asked.scope.split(" ").sort(), [
      "Calendars.ReadWrite",
      "Files.Read",
      "Mail.Read",
      "User.Read",
      "offline_access",
    ]);
    assert.equal(tokenBodies.length, 1);
    assert.equal(tokenBodies[0].code, "stand-in-code-0001");
    assert.ok(tokenBodies[0].code_verifier.length >= 43);
    ok(
      "connecting asks only to read files and mail and to keep a calendar, and proves the sign-in is its own"
    );
    const [stored] = await q(
      "SELECT sealedTokens, account FROM oauth_connections"
    );
    assert.equal(stored.account, "pm@erector.example");
    assert.ok(!String(stored.sealedTokens).includes("stand-in-access"));
    assert.ok(!String(stored.sealedTokens).includes("stand-in-refresh"));
    assert.equal((await q("SELECT id FROM oauth_states")).length, 0);
    ok("the sign-in is stored sealed, and the one-time state is used up");
    await shot("settings");

    // The same code a second time does nothing.
    await assert.rejects(
      api.connect.finish.mutate({
        provider: "microsoft",
        code: "stand-in-code-0001",
        state: asked.state,
      }),
      /expired|not valid/
    );
    assert.equal(tokenBodies.length, 1);
    ok("a replayed sign-in link is refused without reaching Microsoft");

    // OneDrive: into a folder on the job.
    await page.goto(`${origin}/jobs/${jobId}/documents`);
    await page.getByRole("button", { name: "New folder" }).first().click();
    await page.getByLabel("Folder name").fill("From the office");
    await page.getByRole("button", { name: "Create folder" }).click();
    await page
      .locator('tr[data-folder="From the office"] button', {
        hasText: "From the office",
      })
      .click();
    await page.getByText("This folder is empty").waitFor();
    await page.getByRole("button", { name: "Add from Microsoft 365" }).click();
    await page
      .getByRole("menuitem", { name: "Copy files from OneDrive" })
      .click();
    const drive = page.getByRole("dialog");
    await drive.getByText("Over 25 MB").waitFor();
    assert.ok(
      await drive.getByRole("checkbox").first().isDisabled(),
      "a file over the limit cannot be ticked"
    );
    await drive.getByRole("button", { name: "Job files" }).click();
    await drive.getByText("Erection plan.pdf").click();
    await shot("onedrive");
    await drive.getByRole("button", { name: "Copy to job" }).click();
    await page.locator("tr", { hasText: "Erection plan" }).first().waitFor();
    const [folder] = await q(
      "SELECT id FROM document_folders WHERE name='From the office'"
    );
    const [copied] = await q(
      "SELECT folderId FROM documents WHERE name LIKE 'Erection plan%'"
    );
    assert.equal(copied.folderId, folder.id);
    ok(
      "a OneDrive file is copied into the open folder; one over 25 MB cannot be picked"
    );

    // Outlook: the email and its attachment.
    await page.getByRole("button", { name: "Add from Microsoft 365" }).click();
    await page.getByRole("menuitem", { name: "File an Outlook email" }).click();
    const mail = page.getByRole("dialog");
    await mail.getByRole("radio", { name: /Load 3 ship date/ }).click();
    await shot("outlook");
    await mail.getByRole("button", { name: "File email" }).click();
    await page.locator("tr", { hasText: "BOL 3" }).first().waitFor();
    const filed = await q(
      "SELECT d.name, d.category, v.notes FROM documents d JOIN document_versions v ON v.documentId=d.id WHERE d.folderId=? ORDER BY d.id",
      [folder.id]
    );
    assert.deepEqual(
      filed.map(f => f.name),
      ["Erection plan", "Load 3 ship date", "BOL 3"]
    );
    assert.equal(filed[1].category, "correspondence");
    assert.match(filed[1].notes, /Dana Fabricator.*2026-12-01/);
    ok(
      "an Outlook email is filed as correspondence with its attachment beside it"
    );

    // Calendar.
    await page.goto(`${origin}/settings`);
    const row = page.locator('[data-calendar-job="26-501"]');
    await row.getByRole("checkbox").click();
    await row.getByText(/^Updated /).waitFor();
    assert.deepEqual(
      calendars.map(c => c.name),
      ["SteelBuild Pro"]
    );
    const made = [...events.values()];
    const load = made.find(e => /Load 3 delivery/.test(e.subject));
    assert.ok(load, "the open delivery is on the calendar");
    assert.equal(load.isAllDay, true);
    assert.equal(load.start.dateTime, `${soon}T00:00:00`);
    assert.ok(made.every(e => e.calendar === calendars[0].id));
    assert.ok(
      made.every(e => !e.attendees),
      "nobody is invited"
    );
    ok(
      `ticking a job puts ${made.length} all-day entr${made.length === 1 ? "y" : "ies"} in a calendar of the app's own`
    );
    await shot("calendar");

    // Receiving the load takes it off at the next update.
    await q("UPDATE deliveries SET status='received', receivedDate=?", [today]);
    await row.getByRole("button", { name: "Update now" }).click();
    await page
      .getByText(/Calendar updated: 0 added, 0 changed, 1 removed/)
      .waitFor();
    assert.ok(![...events.values()].some(e => /Load 3/.test(e.subject)));
    ok("a received load comes off the calendar");

    // Phone width.
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`${origin}/jobs/${jobId}/documents`);
    await page
      .getByRole("button", { name: "Add from Microsoft 365" })
      .waitFor();
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375
    );
    await page.getByRole("button", { name: "Add from Microsoft 365" }).click();
    await page
      .getByRole("menuitem", { name: "Copy files from OneDrive" })
      .click();
    await page.getByRole("dialog").getByText("Job files").waitFor();
    assert.ok(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375
    );
    await page.waitForTimeout(400); // let the dialog finish opening before the picture
    await shot("phone");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1600, height: 1000 });
    ok("the picker fits a phone");

    // Disconnect.
    await page.goto(`${origin}/settings`);
    await page
      .getByRole("button", { name: /^Disconnect/ })
      .first()
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: /^Disconnect/ })
      .click();
    await page
      .getByRole("button", { name: "Connect to Microsoft 365" })
      .waitFor();
    assert.equal(events.size, 0, "this app's calendar entries are taken down");
    assert.equal((await q("SELECT id FROM oauth_connections")).length, 0);
    assert.equal((await q("SELECT id FROM calendar_subscriptions")).length, 0);
    assert.equal((await q("SELECT id FROM calendar_events")).length, 0);
    assert.equal(
      (await q("SELECT id FROM documents WHERE folderId=?", [folder.id]))
        .length,
      3
    );
    ok(
      "disconnecting removes the stored sign-in and the calendar entries; filed documents stay"
    );

    // What never happened.
    const writes = seen.filter(s => !s.startsWith("GET "));
    assert.ok(
      writes.every(s =>
        /^(POST|PATCH|DELETE) \/me\/(calendars|events)/.test(s)
      ),
      `only the calendar was written to: ${writes.join(", ")}`
    );
    assert.ok(!seen.some(s => /sendMail|\/send|\/move|\/copy/.test(s)));
    ok("nothing was sent, changed or deleted in mail or files");
    void work;
  });
} finally {
  standIn.close();
}
