import { afterEach, describe, expect, it } from "vitest";
import { setMailTransportFactory } from "../services/mail";
import { legalHtml, renderMarkdown } from "./legal";
import { checkEmailPage, legalPage, signupForm, statusPage } from "./pages";
import { allowAttempt, resetAttempts } from "./routes";
import {
  signupSettings,
  validateSignupInput,
  type SignupSettings,
} from "./signup";

const base = {
  SHARED_HOSTING: "true",
  CONTROL_DATABASE_URL: "mysql://control:pw@db.internal/sbpcontrol",
  SIGNUP_ENABLED: "true",
  PLATFORM_HOST: "signup.example.test",
  TENANT_BASE_DOMAIN: "example.test",
  PROVISIONING_DATABASE_URL: "mysql://root:pw@db.internal",
  OIDC_ISSUER: "https://login.example.test",
  OIDC_CLIENT_ID: "client",
  OIDC_CLIENT_SECRET: "provider-secret",
  TERMS_VERSION: "2026-09-21",
  TERMS_URL: "https://example.test/terms",
  PRIVACY_URL: "https://example.test/privacy",
  DPA_URL: "https://example.test/dpa",
  SIGNUP_ACCESS_CODE: "pilot-code-1234",
};
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  setMailTransportFactory(undefined);
  resetAttempts();
});
const open = (env: Record<string, string | undefined> = base) => {
  const result = signupSettings(env as NodeJS.ProcessEnv);
  if (!result.ok) throw new Error(result.reason);
  return result.settings;
};

describe("signup settings", () => {
  it("opens only when everything needed is present", () => {
    const settings = open();
    expect(settings.platformHost).toBe("signup.example.test");
    expect(settings.trialDays).toBe(14);
    expect(settings.documents.map(d => d.key)).toEqual([
      "terms",
      "privacy",
      "dpa",
    ]);
    expect(settings.emailVerification).toBe(false);
  });
  it("stays closed, with the reason, for every gap", () => {
    const closed = (change: Record<string, string | undefined>) => {
      const result = signupSettings({
        ...base,
        ...change,
      } as NodeJS.ProcessEnv);
      return result.ok ? "open" : result.reason;
    };
    expect(closed({ SIGNUP_ENABLED: undefined })).toMatch(/SIGNUP_ENABLED/);
    expect(closed({ CONTROL_DATABASE_URL: undefined })).toMatch(
      /CONTROL_DATABASE_URL/
    );
    expect(
      closed({
        TERMS_VERSION: undefined,
        DPA_URL: undefined,
        LEGAL_DIR: "/nonexistent",
      })
    ).toMatch(/missing TERMS_VERSION, DPA_URL/);
    expect(closed({ PRIVACY_URL: "http://example.test/privacy" })).toMatch(
      /PRIVACY_URL must be an https/
    );
    expect(closed({ PLATFORM_HOST: "https://signup.example.test" })).toMatch(
      /plain hostnames/
    );
    expect(closed({ SIGNUP_ACCESS_CODE: undefined })).toMatch(
      /either email .* or SIGNUP_ACCESS_CODE/
    );
    expect(closed({ SIGNUP_ACCESS_CODE: "short" })).toMatch(/at least 12/);
  });
});

describe("signup form validation", () => {
  const good = {
    companyName: "  Acme   Erectors ",
    slug: "Acme-Erectors",
    email: "PM@Acme.test",
    acceptTerms: "yes",
    accessCode: "pilot-code-1234",
  };
  const check = (
    change: Record<string, unknown>,
    settings: SignupSettings = open()
  ) => validateSignupInput({ ...good, ...change }, settings);
  it("normalizes a valid request", () => {
    const { input, errors } = check({});
    expect(errors).toEqual({});
    expect(input).toEqual({
      companyName: "Acme Erectors",
      slug: "acme-erectors",
      email: "pm@acme.test",
    });
  });
  it("rejects bad addresses, reserved names and the platform's own name", () => {
    for (const slug of [
      "ab",
      "1acme",
      "acme_",
      "-acme",
      "acme-",
      "ac--me",
      "a".repeat(41),
      "x-y",
      "Ünï",
    ])
      expect(check({ slug }).errors.slug, slug).toMatch(/3 to 29/);
    for (const slug of ["www", "admin", "signup", "steel-build", "a-p-i"])
      expect(check({ slug }).errors.slug, slug).toMatch(/reserved/);
    const custom = open({ ...base, PLATFORM_HOST: "start.example.test" });
    expect(
      check({ slug: "start", accessCode: "pilot-code-1234" }, custom).errors
        .slug
    ).toMatch(/reserved/);
  });
  it("requires acceptance, a real email and the access code", () => {
    expect(check({ acceptTerms: undefined }).errors.terms).toBeTruthy();
    expect(check({ acceptTerms: "on" }).errors.terms).toBeTruthy();
    expect(check({ email: "not-an-email" }).errors.email).toBeTruthy();
    expect(
      check({ accessCode: "pilot-code-1235" }).errors.accessCode
    ).toBeTruthy();
    expect(check({ accessCode: "" }).errors.accessCode).toBeTruthy();
    expect(check({ companyName: "A" }).errors.companyName).toBeTruthy();
    expect(check({ companyName: ["x"] }).errors.companyName).toBeTruthy();
  });
});

describe("signup pages", () => {
  it("escapes everything a visitor typed", () => {
    const html = signupForm(
      open(),
      { companyName: '"><script>x</script>', slug: "a<b", email: "x@y" },
      { form: "<b>bad</b>" }
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>bad</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(checkEmailPage("<i>@x.test")).not.toContain("<i>");
    const ready = statusPage({
      status: "ready",
      companyName: "<Acme>",
      email: "a@b.test",
      address: "https://acme.example.test/",
      error: null,
    });
    expect(ready).toContain("&lt;Acme&gt;");
    expect(ready).toContain('href="https://acme.example.test/"');
  });
  it("links each document, states the version, and labels every field", () => {
    const html = signupForm(open());
    for (const url of [base.TERMS_URL, base.PRIVACY_URL, base.DPA_URL])
      expect(html).toContain(`href="${url}"`);
    expect(html).toContain("version 2026-09-21");
    for (const id of [
      "companyName",
      "slug",
      "email",
      "accessCode",
      "acceptTerms",
    ]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    const withErrors = signupForm(open(), {}, { slug: "Taken" });
    expect(withErrors).toContain('aria-describedby="slug-err"');
    expect(withErrors).toContain('id="slug-err"');
  });
  it("refreshes only while the workspace is being built", () => {
    const status = {
      companyName: "Acme",
      email: "a@b.test",
      address: "https://acme.example.test/",
      error: null,
    };
    expect(statusPage({ ...status, status: "provisioning" })).toContain(
      'http-equiv="refresh"'
    );
    expect(statusPage({ ...status, status: "ready" })).not.toContain(
      'http-equiv="refresh"'
    );
    expect(
      statusPage({ ...status, status: "failed", error: "Could not create" })
    ).toContain("Could not create");
  });
});

describe("signup rate limit", () => {
  it("allows the limit per hour and then refuses until the window passes", () => {
    const t = 1_000_000;
    for (let i = 0; i < 3; i++)
      expect(allowAttempt("ip:1", 3, t + i)).toBe(true);
    expect(allowAttempt("ip:1", 3, t + 10)).toBe(false);
    expect(allowAttempt("ip:2", 3, t + 10)).toBe(true);
    expect(allowAttempt("ip:1", 3, t + 3_600_001)).toBe(true);
  });
});

describe("legal documents", () => {
  it("renders _underscore_ italics without touching snake_case", () => {
    expect(renderMarkdown("_Version 1. Effective today._")).toContain(
      "<em>Version 1. Effective today.</em>"
    );
    expect(renderMarkdown("Set TERMS_VERSION and DPA_URL.")).toContain(
      "Set TERMS_VERSION and DPA_URL."
    );
  });
  it("publishes all three from the repository and links them by default", () => {
    for (const doc of ["terms", "privacy", "dpa"] as const) {
      const html = legalHtml(doc);
      expect(html, doc).toContain("<h1>");
      expect(html, doc).toContain(
        "<em>Version 2026-11-30. Effective November 30, 2026.</em>"
      );
      // Released as approved: no pilot notice and no passage left marked for review.
      expect(html, doc).not.toMatch(/pilot version|Open item/i);
      // Nothing left over from the draft templates or the earlier product build.
      expect(html, doc).not.toMatch(
        /\[[A-Z][^\]]*\]|Supabase|OpenAI|RFI Copilot|MCP|Legal Entity Name/
      );
    }
    const { TERMS_URL: _t, PRIVACY_URL: _p, DPA_URL: _d, ...rest } = base;
    expect(open(rest).documents.map(d => d.url)).toEqual([
      "https://signup.example.test/legal/terms",
      "https://signup.example.test/legal/privacy",
      "https://signup.example.test/legal/dpa",
    ]);
    // An explicit link still wins.
    expect(open(base).documents[0].url).toBe(base.TERMS_URL);
  });
  it("renders the supported Markdown and escapes everything else", () => {
    const html = renderMarkdown(
      [
        "# Title",
        "",
        "First line",
        "continues. **Bold** and *italic* and [a link](https://example.test/x).",
        "",
        "- one <script>alert(1)</script>",
        "- two",
        "",
        "1. first",
        "2. second",
        "",
        "| Provider | Purpose |",
        "| --- | --- |",
        "| Railway | Hosting & files |",
        "",
        "[bad](javascript:alert(1))",
      ].join("\n")
    );
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain(
      '<p>First line continues. <strong>Bold</strong> and <em>italic</em> and <a href="https://example.test/x" rel="noopener noreferrer">a link</a>.</p>'
    );
    expect(html).toContain(
      "<ul><li>one &lt;script&gt;alert(1)&lt;/script&gt;</li><li>two</li></ul>"
    );
    expect(html).toContain("<ol><li>first</li><li>second</li></ol>");
    expect(html).toContain('<th scope="col">Provider</th>');
    expect(html).toContain("<td>Hosting &amp; files</td>");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript');
  });
  it("marks the current document in the navigation", () => {
    const html = legalPage("Privacy Policy", "<p>x</p>", [
      { href: "/legal/terms", label: "Terms of Service", current: false },
      { href: "/legal/privacy", label: "Privacy Policy", current: true },
    ]);
    expect(html).toContain('<a href="/legal/terms">Terms of Service</a>');
    expect(html).toContain(
      '<li aria-current="page"><strong>Privacy Policy</strong></li>'
    );
    expect(html).toContain('class="wide"');
  });
});
