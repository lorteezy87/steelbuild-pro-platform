import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFS, resolvePrefs, wantsEmail } from "@shared/prefs";
import { sendMail, setMailTransportFactory } from "./mail";
import {
  composeNotificationEmail,
  readUnsubscribeToken,
  unsubscribeToken,
} from "./notificationEmail";

const SECRET = "s".repeat(40);

afterEach(() => {
  vi.unstubAllEnvs();
  setMailTransportFactory(null);
});

describe("unsubscribe tokens", () => {
  it("round-trips one person and one topic", () => {
    const t = unsubscribeToken(42, "rfi_due", SECRET)!;
    expect(readUnsubscribeToken(t, SECRET)).toEqual({
      userId: 42,
      topic: "rfi_due",
    });
    expect(
      readUnsubscribeToken(unsubscribeToken(7, "digest", SECRET)!, SECRET)
    ).toEqual({ userId: 7, topic: "digest" });
  });

  it("refuses a changed token, another company's secret, or no secret", () => {
    const t = unsubscribeToken(42, "rfi_due", SECRET)!;
    const [payload, mac] = t.split(".");
    const other = Buffer.from("43.rfi_due").toString("base64url");
    expect(readUnsubscribeToken(`${other}.${mac}`, SECRET)).toBeNull();
    expect(
      readUnsubscribeToken(`${payload}.x${mac.slice(1)}`, SECRET)
    ).toBeNull();
    expect(readUnsubscribeToken(t, "o".repeat(40))).toBeNull();
    expect(readUnsubscribeToken(t, "")).toBeNull();
    expect(unsubscribeToken(42, "rfi_due", "")).toBeNull();
    expect(readUnsubscribeToken("garbage", SECRET)).toBeNull();
  });

  it("refuses a topic that is not a notification category", () => {
    const payload = Buffer.from("42.billing").toString("base64url");
    const forged = unsubscribeToken(42, "rfi_due", SECRET)!.split(".")[1];
    expect(readUnsubscribeToken(`${payload}.${forged}`, SECRET)).toBeNull();
  });
});

describe("who gets email", () => {
  it("emails the working categories by default, not reports or general updates", () => {
    const p = resolvePrefs({}, {});
    expect(wantsEmail(p, "rfi_due")).toBe(true);
    expect(wantsEmail(p, "assignment")).toBe(true);
    expect(wantsEmail(p, "approval")).toBe(true);
    expect(wantsEmail(p, "report")).toBe(false);
    expect(wantsEmail(p, "other")).toBe(false);
    expect(p.notifications.emailDigest).toBe(false);
  });

  it("never emails a category switched off in the app", () => {
    const p = resolvePrefs(
      {},
      { notifications: { events: { rfi_due: false } } }
    );
    expect(wantsEmail(p, "rfi_due")).toBe(false);
  });

  it("applies company defaults, and a person's own choice over them", () => {
    const company = {
      notifications: { emailEvents: { delivery_late: false } },
    };
    expect(wantsEmail(resolvePrefs(company, {}), "delivery_late")).toBe(false);
    const own = { notifications: { emailEvents: { delivery_late: true } } };
    expect(wantsEmail(resolvePrefs(company, own), "delivery_late")).toBe(true);
    // Default record still holds for keys neither layer set.
    expect(DEFAULT_PREFS.notifications.emailEvents.other).toBe(false);
  });
});

describe("message", () => {
  const base = {
    to: "foreman@gmail.com",
    note: {
      title: "RFI 012 response due tomorrow",
      body: "Embed plate at grid C/4 <script>",
      link: "/jobs/5/logs?rfi=12",
    },
    topic: "rfi_due" as const,
    company: "FM Steel",
    origin: "https://fmsteel.steelbuild-pro.com",
    unsubscribe: "tok.en",
  };

  it("names the company and the person, and sends replies to that person", () => {
    const m = composeNotificationEmail({
      ...base,
      actor: { id: 1, name: "Nick Lortz", email: "nick@fmsteel.com" },
    });
    expect(m.subject).toBe("FM Steel: RFI 012 response due tomorrow");
    expect(m.fromName).toBe("Nick Lortz via SteelBuild Pro");
    expect(m.replyTo).toBe("nick@fmsteel.com");
    expect(m.text).toContain(
      "Open in SteelBuild Pro: https://fmsteel.steelbuild-pro.com/jobs/5/logs?rfi=12"
    );
    expect(m.unsubscribeUrl).toBe(
      "https://fmsteel.steelbuild-pro.com/api/email/unsubscribe?t=tok.en"
    );
    expect(m.text).toContain(
      "RFI response due email is on for you at FM Steel"
    );
  });

  it("uses the company as sender when nobody acted, and escapes text in HTML", () => {
    const m = composeNotificationEmail({ ...base, actor: null });
    expect(m.fromName).toBe("FM Steel via SteelBuild Pro");
    expect(m.replyTo).toBeUndefined();
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).not.toContain("<script>");
  });

  it("only links to this company's own pages", () => {
    for (const link of [
      "https://evil.test/x",
      "//evil.test/x",
      "javascript:alert(1)",
    ]) {
      const m = composeNotificationEmail({
        ...base,
        note: { ...base.note, link },
      });
      expect(m.text).not.toContain("evil");
      expect(m.html).not.toContain("evil");
      expect(m.html).not.toContain("javascript:");
    }
  });

  it("leaves links out when the company's address is unknown", () => {
    const m = composeNotificationEmail({ ...base, origin: null });
    expect(m.text).not.toContain("http");
    expect(m.unsubscribeUrl).toBeUndefined();
  });
});

describe("sending", () => {
  it("passes the sender name, reply-to and one-click unsubscribe to SMTP", async () => {
    vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test:465");
    vi.stubEnv(
      "MAIL_FROM",
      "SteelBuild Pro <notifications@steelbuild-pro.com>"
    );
    const sent: Record<string, unknown>[] = [];
    setMailTransportFactory(() => ({
      sendMail: async (m: object) =>
        void sent.push(m as Record<string, unknown>),
    }));
    await sendMail({
      to: "a@b.test",
      subject: "s",
      text: "t",
      fromName: 'Nick "N" <Lortz>\r\nBcc: x@y.test',
      replyTo: "nick@fmsteel.com",
      unsubscribeUrl: "https://x.test/api/email/unsubscribe?t=1",
    });
    expect(sent[0].from).toEqual({
      name: "Nick N Lortz Bcc: x@y.test",
      address: "notifications@steelbuild-pro.com",
    });
    expect(sent[0].replyTo).toBe("nick@fmsteel.com");
    expect(sent[0].headers).toEqual({
      "List-Unsubscribe": "<https://x.test/api/email/unsubscribe?t=1>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("drops a reply-to that is not one plain address", async () => {
    vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test:465");
    vi.stubEnv(
      "MAIL_FROM",
      "SteelBuild Pro <notifications@steelbuild-pro.com>"
    );
    const sent: Record<string, unknown>[] = [];
    setMailTransportFactory(() => ({
      sendMail: async (m: object) =>
        void sent.push(m as Record<string, unknown>),
    }));
    await sendMail({
      to: "a@b.test",
      subject: "s",
      text: "t",
      replyTo: "a@b.test, c@d.test",
    });
    expect(sent[0].replyTo).toBeUndefined();
    expect(sent[0].from).toBe(
      "SteelBuild Pro <notifications@steelbuild-pro.com>"
    );
  });
});
