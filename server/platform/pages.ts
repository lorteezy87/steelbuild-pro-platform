import { escapeHtml } from "../services/mail";
import type { FieldErrors, SignupSettings } from "./signup";

/**
 * Server-rendered pages for the platform host (signup and its status). Plain HTML and CSS with no
 * script, so they work under a strict Content-Security-Policy and do not depend on the app bundle.
 * The public front page is in landing.ts; these pages share its typefaces and colours.
 */
const e = escapeHtml;

export function page(
  title: string,
  body: string,
  options: { refreshSeconds?: number; wide?: boolean; index?: boolean } = {}
) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${options.index ? `<meta name="description" content="Project management for structural steel erectors and fabricators: schedules, drawings, daily reports, lift plans and job cost in one place.">` : `<meta name="robots" content="noindex">`}
${options.refreshSeconds ? `<meta http-equiv="refresh" content="${options.refreshSeconds}">` : ""}
<title>${e(title)} · SteelBuild Pro</title>
<link rel="icon" href="/site/icon.png">
<style>
@font-face{font-family:"Big Shoulders Display";font-weight:800;font-display:swap;src:url(/site/fonts/big-shoulders-display-latin-800-normal.woff2) format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-weight:400;font-display:swap;src:url(/site/fonts/ibm-plex-sans-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:"IBM Plex Sans";font-weight:600;font-display:swap;src:url(/site/fonts/ibm-plex-sans-latin-600-normal.woff2) format("woff2")}
:root{--bg:#eef1f2;--card:#fff;--ink:#17212b;--muted:#4a5a69;--line:#cfd7dd;--accent:#1f4e79;--bad:#a3260f}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 1rem/1.55 "IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.mark{display:flex;align-items:center;gap:.55rem;max-width:34rem;margin:0 auto;padding:1.5rem 1.25rem 0;font:800 1.45rem/1 "Big Shoulders Display","Arial Narrow",sans-serif;letter-spacing:.02em;color:var(--ink);text-decoration:none}
.mark.wide{max-width:50rem}
.mark svg{width:1.5rem;height:1rem}
main{max-width:34rem;margin:0 auto;padding:1.5rem 1.25rem 2.5rem}
main.wide{max-width:50rem}
h1{font:800 2.3rem/1 "Big Shoulders Display","Arial Narrow",sans-serif;letter-spacing:.005em;margin:0 0 .5rem}
h2{font-size:1.2rem;margin:1.75rem 0 .25rem}
h3{font-size:1.05rem;margin:1.25rem 0 .25rem}
li{margin:.2rem 0}
.table{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.95rem}
th,td{border:1px solid var(--line);padding:.45rem .6rem;text-align:left;vertical-align:top}
.docs{display:flex;flex-wrap:wrap;gap:.25rem 1rem;margin:0 0 1rem;padding:0;list-style:none;font-size:.9rem}
.card{background:var(--card);border:1px solid var(--ink);padding:1.75rem}
p{margin:.5rem 0}
.muted{color:var(--muted);font-size:.9rem}
label{display:block;font-weight:600;margin:1rem 0 .25rem}
input[type=text],input[type=email],input[type=password]{width:100%;padding:.65rem .7rem;font:inherit;color:inherit;background:#fff;border:1px solid #8a9cad;border-radius:3px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.addr{display:flex;align-items:center;gap:.4rem}
.addr input{flex:1}
.check{display:flex;gap:.6rem;align-items:flex-start;margin-top:1.1rem;font-weight:400}
.check input{margin-top:.3rem}
.err{color:var(--bad);font-size:.9rem;margin:.25rem 0 0}
.alert{border:1px solid var(--bad);border-radius:3px;padding:.6rem .75rem;color:var(--bad)}
button,.button{display:inline-block;margin-top:1.25rem;padding:.8rem 1.2rem;font:inherit;font-weight:600;color:var(--ink);background:#f5bb00;border:2px solid #f5bb00;border-radius:3px;cursor:pointer;text-decoration:none}
button:hover,.button:hover{background:var(--ink);border-color:var(--ink);color:#fff}
a{color:var(--accent);text-underline-offset:.18em}
ol{padding-left:1.25rem}
</style>
</head>
<body><a class="mark${options.wide ? " wide" : ""}" href="/" aria-label="SteelBuild Pro home"><svg viewBox="0 0 32 21" aria-hidden="true"><path d="M16 1 31 10.5 16 20 1 10.5Z" fill="#f5bb00" stroke="#17212b" stroke-width="2"/></svg>SteelBuild Pro</a>
<main${options.wide ? ' class="wide"' : ""}><div class="card">
${body}
</div></main></body></html>`;
}

const error = (message: string | undefined, id: string) =>
  message ? `<p class="err" id="${id}">${e(message)}</p>` : "";

export function signupForm(
  settings: SignupSettings,
  values: Partial<Record<"companyName" | "slug" | "email", string>> = {},
  errors: FieldErrors = {}
) {
  const documents = settings.documents
    .map(
      d =>
        `<a href="${e(d.url)}" target="_blank" rel="noopener noreferrer">${e(d.label)}</a>`
    )
    .join(", ");
  const field = (
    name: "companyName" | "slug" | "email",
    type: string,
    extra: string
  ) =>
    `<input type="${type}" id="${name}" name="${name}" value="${e(values[name] ?? "")}" required ${extra}${errors[name] ? ` aria-invalid="true" aria-describedby="${name}-err"` : ""}>`;
  return page(
    "Create your workspace",
    `<h1>Create your workspace</h1>
<p class="muted">${settings.trialDays}-day trial. No card needed to start.</p>
${errors.form ? `<p class="alert" role="alert">${e(errors.form)}</p>` : ""}
<form method="post" action="/signup" novalidate>
<label for="companyName">Company name</label>
${field("companyName", "text", 'maxlength="120" autocomplete="organization"')}
${error(errors.companyName, "companyName-err")}
<label for="slug">Workspace address</label>
<div class="addr">${field("slug", "text", 'maxlength="40" autocapitalize="none" spellcheck="false"')}<span class="muted">.${e(settings.baseDomain)}</span></div>
${error(errors.slug, "slug-err")}
<label for="email">Your work email</label>
${field("email", "email", 'maxlength="254" autocomplete="email"')}
<p class="muted">You become the administrator. Sign in with this same address the first time.</p>
${error(errors.email, "email-err")}
${
  settings.accessCode
    ? `<label for="accessCode">Access code</label>
<input type="password" id="accessCode" name="accessCode" required autocomplete="off"${errors.accessCode ? ' aria-invalid="true" aria-describedby="accessCode-err"' : ""}>
${error(errors.accessCode, "accessCode-err")}`
    : ""
}
<label class="check" for="acceptTerms"><input type="checkbox" id="acceptTerms" name="acceptTerms" value="yes" required${errors.terms ? ' aria-invalid="true" aria-describedby="terms-err"' : ""}>
<span>I have read and accept the ${documents} (version ${e(settings.termsVersion)}) on behalf of this company.</span></label>
${error(errors.terms, "terms-err")}
<button type="submit">Create workspace</button>
</form>`
  );
}

export const checkEmailPage = (email: string) =>
  page(
    "Check your email",
    `<h1>Check your email</h1>
<p>We sent a confirmation link to <strong>${e(email)}</strong>. Open it to create the workspace.</p>
<p class="muted">The link works for 24 hours. Nothing is created until you confirm.</p>`
  );

export function statusPage(status: {
  status: string;
  companyName: string;
  email: string;
  address: string;
  error: string | null;
}) {
  if (status.status === "ready")
    return page(
      "Your workspace is ready",
      `<h1>${e(status.companyName)} is ready</h1>
<ol>
<li>Open your workspace: <a href="${e(status.address)}">${e(status.address.replace(/^https:\/\/|\/$/g, ""))}</a></li>
<li>Sign in or create your login with <strong>${e(status.email)}</strong>. That address becomes the administrator.</li>
<li>Invite your team under Administration.</li>
</ol>
<a class="button" href="${e(status.address)}">Open workspace</a>`
    );
  if (status.status === "provisioning")
    return page(
      "Creating your workspace",
      `<h1>Creating your workspace</h1>
<p role="status">This takes about a minute. This page updates on its own.</p>
<p class="muted">If it does not, <a href="">reload the page</a>.</p>`,
      { refreshSeconds: 4 }
    );
  if (status.status === "pending_verification")
    return checkEmailPage(status.email);
  if (status.status === "expired")
    return page(
      "Link expired",
      `<h1>That link has expired</h1><p>Nothing was created. <a href="/signup">Start again</a>.</p>`
    );
  return page(
    "Something went wrong",
    `<h1>The workspace was not created</h1>
<p class="alert" role="alert">${e(status.error ?? "The workspace could not be created.")}</p>
<p><a href="/signup">Start again</a></p>`
  );
}

export const chooseWorkspacePage = (
  companies: { name: string; url: string }[]
) =>
  page(
    "Choose a workspace",
    `<h1>Choose a workspace</h1><p>Your account belongs to more than one company.</p><ul>${companies
      .map(c => `<li><a href="${e(c.url)}">${e(c.name)}</a></li>`)
      .join("")}</ul>`
  );

export const noWorkspacePage = (signupOpen: boolean) =>
  page(
    "No workspace found",
    `<h1>No workspace found for this account</h1>
<p>You signed in, but this account has not been added to a company yet.</p>
<ol><li>If your company already uses SteelBuild Pro, ask its administrator for an invitation and open the link in that message.</li>
<li>If you used a different email address before, <a href="/signin">sign in again</a> with that one.</li>
${signupOpen ? `<li>To set up a new company, <a href="/signup">start a workspace</a>.</li>` : ""}</ol>`
  );

export const signInFailedPage = () =>
  page(
    "Sign-in did not finish",
    `<h1>Sign-in did not finish</h1><p>Nothing was changed. <a href="/signin">Try again</a>.</p>`
  );

export const closedPage = () =>
  page(
    "Signups are closed",
    `<h1>Signups are closed</h1><p>New workspaces cannot be created here right now.</p>`
  );

export const notFoundPage = () =>
  page(
    "Not found",
    `<h1>Page not found</h1><p><a href="/">Go to the start page</a></p>`
  );

export const legalPage = (
  title: string,
  html: string,
  links: { href: string; label: string; current: boolean }[]
) =>
  page(
    title,
    `<nav aria-label="Legal documents"><ul class="docs">${links
      .map(link =>
        link.current
          ? `<li aria-current="page"><strong>${e(link.label)}</strong></li>`
          : `<li><a href="${e(link.href)}">${e(link.label)}</a></li>`
      )
      .join("")}</ul></nav>
${html}`,
    { wide: true }
  );
