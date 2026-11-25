import { afterEach, describe, expect, it, vi } from "vitest";
import {
  escapeHtml,
  graphMailConfig,
  mailConfig,
  setGraphFetch,
  mailEnabled,
  sendMail,
  setMailTransportFactory,
} from "./mail";

afterEach(() => {
  vi.unstubAllEnvs();
  setMailTransportFactory(null);
  setGraphFetch(null);
});
const configured = () => {
  vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test:465");
  vi.stubEnv("MAIL_FROM", "SteelBuild Pro <no-reply@example.test>");
};

describe("mail configuration", () => {
  it("is off unless both settings are present", () => {
    expect(mailConfig({})).toBeNull();
    expect(mailConfig({ SMTP_URL: "smtps://h.example.test" })).toBeNull();
    expect(mailConfig({ MAIL_FROM: "a@example.test" })).toBeNull();
    expect(mailEnabled()).toBe(false);
  });
  it("rejects a non-SMTP URL and a sender that could inject headers", () => {
    expect(() =>
      mailConfig({ SMTP_URL: "https://x.test", MAIL_FROM: "a@example.test" })
    ).toThrow("smtp://");
    expect(() =>
      mailConfig({
        SMTP_URL: "smtps://smtp.example.test",
        MAIL_FROM: "a@example.test\r\nBcc: evil@example.test",
      })
    ).toThrow("MAIL_FROM");
    expect(() =>
      mailConfig({ SMTP_URL: "smtps://smtp.example.test", MAIL_FROM: "nobody" })
    ).toThrow("MAIL_FROM");
  });
});

describe("sendMail", () => {
  it("does nothing and reports false when email is not configured", async () => {
    const send = vi.fn();
    setMailTransportFactory(() => ({ sendMail: send }));
    expect(
      await sendMail({ to: "a@example.test", subject: "s", text: "t" })
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it("sends through the configured transport with single-line headers", async () => {
    configured();
    const send = vi.fn(async () => ({}));
    const urls: string[] = [];
    setMailTransportFactory(url => {
      urls.push(url);
      return { sendMail: send };
    });
    expect(
      await sendMail({
        to: "pat@example.test\r\nBcc: evil@example.test",
        subject: "Hello\r\nX-Injected: 1",
        text: "body",
      })
    ).toBe(true);
    expect(urls).toEqual(["smtps://user:pw@smtp.example.test:465"]);
    const message = send.mock.calls[0][0] as Record<string, string>;
    expect(message.from).toBe("SteelBuild Pro <no-reply@example.test>");
    expect(message.to).not.toMatch(/[\r\n]/);
    expect(message.subject).not.toMatch(/[\r\n]/);
  });
  it("surfaces a provider refusal to the caller", async () => {
    configured();
    setMailTransportFactory(() => ({
      sendMail: async () => {
        throw Object.assign(new Error("refused"), { code: "EAUTH" });
      },
    }));
    await expect(
      sendMail({ to: "a@example.test", subject: "s", text: "t" })
    ).rejects.toThrow("refused");
  });
  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">Tom & Co's</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;Tom &amp; Co&#39;s&lt;/a&gt;"
    );
  });
});

describe("Microsoft 365 email", () => {
  const graph = () => {
    vi.stubEnv("MS_GRAPH_TENANT_ID", "11111111-2222-3333-4444-555555555555");
    vi.stubEnv("MS_GRAPH_CLIENT_ID", "client-id");
    vi.stubEnv("MS_GRAPH_CLIENT_SECRET", "graph-secret-value");
    vi.stubEnv("MAIL_FROM", "SteelBuild Pro <nick@example.test>");
  };
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });

  it("is off with no settings and refuses a partial set", () => {
    expect(graphMailConfig({})).toBeNull();
    expect(() => graphMailConfig({ MS_GRAPH_CLIENT_ID: "x" })).toThrow(
      /together/
    );
    expect(() =>
      graphMailConfig({
        MS_GRAPH_TENANT_ID: "bad/tenant",
        MS_GRAPH_CLIENT_ID: "x",
        MS_GRAPH_CLIENT_SECRET: "y",
        MAIL_FROM: "a@example.test",
      })
    ).toThrow(/MS_GRAPH_TENANT_ID/);
  });

  it("signs in once, sends as the configured mailbox, and takes priority over SMTP", async () => {
    graph();
    vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test:465");
    const smtp = vi.fn();
    setMailTransportFactory(() => ({ sendMail: smtp }));
    const calls: { url: string; body: string; auth: string | null }[] = [];
    setGraphFetch(async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        body: String(init?.body ?? ""),
        auth: headers.get("authorization"),
      });
      return String(input).includes("/oauth2/v2.0/token")
        ? json({ access_token: "token-1", expires_in: 3600 })
        : new Response(null, { status: 202 });
    });
    expect(mailEnabled()).toBe(true);
    expect(
      await sendMail({
        to: "pm@customer.test",
        subject: "Hello\r\nBcc: x@evil.test",
        text: "plain",
        html: "<p>rich</p>",
      })
    ).toBe(true);
    await sendMail({ to: "b@customer.test", subject: "Two", text: "plain" });
    expect(smtp).not.toHaveBeenCalled();
    expect(calls.map(c => new URL(c.url).pathname)).toEqual([
      "/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token",
      "/v1.0/users/nick%40example.test/sendMail",
      "/v1.0/users/nick%40example.test/sendMail",
    ]);
    expect(new URLSearchParams(calls[0].body).get("grant_type")).toBe(
      "client_credentials"
    );
    expect(calls[1].auth).toBe("Bearer token-1");
    const first = JSON.parse(calls[1].body);
    expect(first.message.subject).toBe("Hello Bcc: x@evil.test");
    expect(first.message.body).toEqual({
      contentType: "HTML",
      content: "<p>rich</p>",
    });
    expect(first.message.toRecipients).toEqual([
      { emailAddress: { address: "pm@customer.test" } },
    ]);
    expect(first.saveToSentItems).toBe(false);
    expect(JSON.parse(calls[2].body).message.body.contentType).toBe("Text");
  });

  it("reports failures by code without leaking the secret or the response", async () => {
    graph();
    setGraphFetch(async () =>
      json(
        { error: "invalid_client", error_description: "graph-secret-value" },
        401
      )
    );
    const failure = await sendMail({
      to: "a@b.test",
      subject: "s",
      text: "t",
    }).catch(e => e as Error);
    expect((failure as Error).message).toBe(
      "Microsoft sign-in for email failed (invalid_client)"
    );
    setGraphFetch(async input =>
      String(input).includes("/token")
        ? json({ access_token: "t", expires_in: 3600 })
        : json(
            { error: { code: "ErrorAccessDenied", message: "details" } },
            403
          )
    );
    await expect(
      sendMail({ to: "a@b.test", subject: "s", text: "t" })
    ).rejects.toThrow("Microsoft refused the email (ErrorAccessDenied)");
  });
});
