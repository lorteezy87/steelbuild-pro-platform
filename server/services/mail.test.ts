import { afterEach, describe, expect, it, vi } from "vitest";
import {
  escapeHtml,
  mailConfig,
  mailEnabled,
  sendMail,
  setMailTransportFactory,
} from "./mail";

afterEach(() => {
  vi.unstubAllEnvs();
  setMailTransportFactory(null);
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
