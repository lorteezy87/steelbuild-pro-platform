import { afterEach, describe, expect, it, vi } from "vitest";

const rows: {
  id: number;
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}[] = [];
const deleted: number[] = [];
vi.mock("../db", () => ({
  db: async () => ({
    select: (cols?: unknown) => ({
      from: () => ({ where: async () => (cols ? [{ id: 7 }] : rows) }),
    }),
    delete: () => ({
      where: async () => {
        deleted.push(1);
      },
    }),
  }),
}));
vi.mock("../control/store", () => ({
  controlEnabled: () => false,
  controlPool: () => null,
}));

const {
  allowedPushEndpoint,
  resetPushKeys,
  sendPush,
  setPushSender,
  pushPublicKey,
} = await import("./push");

afterEach(() => {
  rows.length = 0;
  deleted.length = 0;
  setPushSender(null);
  resetPushKeys();
  vi.unstubAllEnvs();
});

describe("push notifications", () => {
  it("only ever calls real push services", () => {
    expect(allowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(
      true
    );
    expect(allowedPushEndpoint("https://web.push.apple.com/QGm")).toBe(true);
    expect(
      allowedPushEndpoint(
        "https://updates.push.services.mozilla.com/wpush/v2/x"
      )
    ).toBe(true);
    expect(
      allowedPushEndpoint("https://wns2-by3p.notify.windows.com/w/?token=x")
    ).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://169.254.169.254/latest",
      "https://localhost/x",
      "https://user@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "not a url",
    ])
      expect(allowedPushEndpoint(bad)).toBe(false);
  });

  it("is off without keys and sends nothing", async () => {
    const send = vi.fn();
    setPushSender(send);
    rows.push({
      id: 1,
      userId: 7,
      endpoint: "https://fcm.googleapis.com/fcm/send/a",
      p256dh: "p",
      auth: "a",
    });
    expect(await pushPublicKey()).toBeNull();
    expect(await sendPush([7], { title: "t" })).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends to each device, keeps links inside the app, and forgets devices that are gone", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
    rows.push(
      {
        id: 1,
        userId: 7,
        endpoint: "https://fcm.googleapis.com/fcm/send/a",
        p256dh: "p",
        auth: "a",
      },
      {
        id: 2,
        userId: 7,
        endpoint: "https://web.push.apple.com/gone",
        p256dh: "p",
        auth: "a",
      },
      {
        id: 3,
        userId: 7,
        endpoint: "https://internal.example/x",
        p256dh: "p",
        auth: "a",
      }
    );
    const payloads: string[] = [];
    setPushSender(async (sub, payload) => {
      if (sub.endpoint.endsWith("/gone"))
        throw Object.assign(new Error("gone"), { statusCode: 410 });
      payloads.push(payload);
    });
    const sent = await sendPush([7], {
      title: "Report approved",
      body: "Nov 25",
      link: "https://evil.example/x",
    });
    expect(sent).toBe(1);
    expect(JSON.parse(payloads[0])).toEqual({
      title: "Report approved",
      body: "Nov 25",
      link: "/",
    });
    expect(deleted).toHaveLength(1);
    payloads.length = 0;
    await sendPush([7], { title: "t", link: "/jobs/3/daily/9" });
    expect(JSON.parse(payloads[0]).link).toBe("/jobs/3/daily/9");
  });
});
