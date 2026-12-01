import { createHmac } from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const rows = new Map<string, string>();
const query = vi.fn(async (sql: string, params: unknown[]) => {
  if (sql.startsWith("SELECT"))
    return [rows.has(String(params[0])) ? [{ 1: 1 }] : []];
  rows.set(String(params[0]), String(params[1]));
  return [{}];
});
let enabled = true;
vi.mock("../control/store", () => ({
  controlEnabled: () => enabled,
  controlPool: () => ({ query }),
}));

const {
  isSuppressed,
  registerResendWebhook,
  suppressionFor,
  verifyResendSignature,
} = await import("./emailSuppression");
const { sendMail, setMailTransportFactory } = await import("./mail");

const secretBytes = Buffer.from("a-test-signing-key-of-some-length");
const secret = `whsec_${secretBytes.toString("base64")}`;
const sign = (
  body: string,
  id = "msg_1",
  ts = Math.floor(Date.now() / 1000)
) => ({
  "svix-id": id,
  "svix-timestamp": String(ts),
  "svix-signature": `v1,${createHmac("sha256", secretBytes)
    .update(`${id}.${ts}.${body}`)
    .digest("base64")}`,
});

beforeEach(() => {
  rows.clear();
  query.mockClear();
  enabled = true;
  vi.stubEnv("RESEND_WEBHOOK_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setMailTransportFactory(null);
});

describe("Resend webhook signature", () => {
  const body = '{"type":"email.bounced"}';
  it("accepts a correct signature, including one of several", () => {
    const h = sign(body);
    expect(verifyResendSignature(Buffer.from(body), h, secret)).toBe(true);
    h["svix-signature"] = `v1,AAAA ${h["svix-signature"]}`;
    expect(verifyResendSignature(Buffer.from(body), h, secret)).toBe(true);
  });
  it("refuses a changed body, an old timestamp and missing headers", () => {
    expect(
      verifyResendSignature(Buffer.from(body + " "), sign(body), secret)
    ).toBe(false);
    const old = sign(body, "msg_1", Math.floor(Date.now() / 1000) - 600);
    expect(verifyResendSignature(Buffer.from(body), old, secret)).toBe(false);
    expect(verifyResendSignature(Buffer.from(body), {}, secret)).toBe(false);
  });
});

describe("which events block an address", () => {
  it("blocks hard bounces and complaints, not temporary bounces or deliveries", () => {
    expect(
      suppressionFor({
        type: "email.bounced",
        data: {
          to: ["A@x.test"],
          bounce: { type: "Permanent", subType: "General" },
        },
      })
    ).toEqual({
      emails: ["A@x.test"],
      reason: "bounced",
      detail: "Permanent / General",
    });
    expect(
      suppressionFor({ type: "email.complained", data: { to: ["a@x.test"] } })
        ?.reason
    ).toBe("complained");
    expect(
      suppressionFor({
        type: "email.bounced",
        data: { to: ["a@x.test"], bounce: { type: "Transient" } },
      })
    ).toBeNull();
    expect(
      suppressionFor({ type: "email.delivered", data: { to: ["a@x.test"] } })
    ).toBeNull();
  });
});

describe("the webhook route and sending", () => {
  let base = "";
  let server: ReturnType<ReturnType<typeof express>["listen"]>;
  beforeAll(async () => {
    const a = express();
    registerResendWebhook(a);
    server = a.listen(0);
    await new Promise(r => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());
  const post = (headers: Record<string, string>, body: string) =>
    fetch(`${base}/api/email/resend/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    });
  const event = JSON.stringify({
    type: "email.bounced",
    data: { to: ["Gone@X.test"], bounce: { type: "Permanent" } },
  });

  it("records a signed bounce, then sendMail refuses that address", async () => {
    const res = await post(sign(event), event);
    expect(res.status).toBe(200);
    expect(rows.get("gone@x.test")).toBe("bounced");
    expect(await isSuppressed(" GONE@x.test ")).toBe(true);

    vi.stubEnv("SMTP_URL", "smtp://u:p@mail.x.test:587");
    vi.stubEnv("MAIL_FROM", "a@b.test");
    const smtp = vi.fn();
    setMailTransportFactory(() => ({ sendMail: smtp }));
    const failure = await sendMail({
      to: "gone@x.test",
      subject: "s",
      text: "t",
    }).catch(e => e as { code?: string });
    expect(failure).toMatchObject({ code: "SUPPRESSED" });
    expect(smtp).not.toHaveBeenCalled();
    await sendMail({ to: "fine@x.test", subject: "s", text: "t" });
    expect(smtp).toHaveBeenCalledOnce();
  });

  it("refuses an unsigned request and is off without the secret", async () => {
    const bad = await post({}, event);
    expect(bad.status).toBe(400);
    expect(rows.size).toBe(0);
    vi.stubEnv("RESEND_WEBHOOK_SECRET", "");
    const off = await post(sign(event), event);
    expect(off.status).toBe(404);
  });

  it("does not block mail when there is no control database", async () => {
    enabled = false;
    expect(await isSuppressed("anyone@x.test")).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});
