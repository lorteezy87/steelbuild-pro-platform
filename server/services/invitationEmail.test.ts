import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../tenancy", () => ({
  sharedHosting: () => true,
  requireTenant: () => ({ id: "alpha", hosts: ["alpha.example.test"] }),
}));
vi.mock("../db", () => ({ db: vi.fn() }));
vi.mock("../security/guard", () => ({ invalidateRoleCache: vi.fn() }));
import { emailInvite } from "./invitations";
import { setMailTransportFactory } from "./mail";

const send = vi.fn(async () => ({}));
const input = {
  host: "alpha.example.test",
  email: "pat@example.test",
  joinPath: "/join#token=" + "a".repeat(64),
  expiresAt: new Date("2026-12-01T00:00:00Z"),
  companyName: "Acme <Steel>",
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  setMailTransportFactory(null);
});
const configured = () => {
  vi.stubEnv("SMTP_URL", "smtps://user:pw@smtp.example.test:465");
  vi.stubEnv("MAIL_FROM", "no-reply@example.test");
  setMailTransportFactory(() => ({ sendMail: send }));
};

describe("invitation email", () => {
  it("is skipped when email is not configured", async () => {
    setMailTransportFactory(() => ({ sendMail: send }));
    expect(await emailInvite(input)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it("sends the join link on the company's own hostname", async () => {
    configured();
    expect(await emailInvite(input)).toBe(true);
    const message = send.mock.calls[0][0] as Record<string, string>;
    expect(message.to).toBe("pat@example.test");
    expect(message.text).toContain(
      "https://alpha.example.test/join#token=" + "a".repeat(64)
    );
    expect(message.text).toContain("2026-12-01");
    expect(message.html).toContain("Acme &lt;Steel&gt;");
    expect(message.html).not.toContain("<Steel>");
  });
  it("never builds a link on a hostname outside the company registry", async () => {
    configured();
    expect(await emailInvite({ ...input, host: "evil.example.test" })).toBe(
      false
    );
    expect(await emailInvite({ ...input, host: undefined })).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it("reports false, without throwing, when the provider refuses", async () => {
    configured();
    send.mockRejectedValueOnce(
      Object.assign(new Error("bad login for pat@example.test"), {
        code: "EAUTH",
      })
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await emailInvite(input)).toBe(false);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("pat@example.test");
    logged.mockRestore();
  });
});
