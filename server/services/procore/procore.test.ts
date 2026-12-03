import { describe, expect, it } from "vitest";
import { procoreCallbackTarget } from "./callback";
import { authorizeUrl } from "./client";
import { procoreConfig } from "./config";
import {
  flagMissing,
  procoreRecordUrl,
  toRecord,
  withheldIds,
} from "./records";

const NONCE = "n".repeat(43);
const env = {
  PROCORE_CLIENT_ID: "id",
  PROCORE_CLIENT_SECRET: "secret",
  PROCORE_BASE_URL: "https://sandbox.procore.com",
  PLATFORM_HOST: "steelbuild-pro.com",
};

describe("Procore settings", () => {
  it("uses Procore's sandbox hosts and this service's callback", () => {
    const c = procoreConfig(env)!;
    expect(c.loginBase).toBe("https://login-sandbox.procore.com");
    expect(c.redirectUri).toBe(
      "https://steelbuild-pro.com/api/integrations/procore/callback"
    );
    const url = new URL(authorizeUrl(c, `fmsteel.${NONCE}`));
    expect(url.origin).toBe("https://login-sandbox.procore.com");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.search).not.toContain("secret");
  });

  it("is off without credentials, and refuses a host that is not Procore's", () => {
    expect(procoreConfig({})).toBeNull();
    expect(
      procoreConfig({ ...env, PROCORE_BASE_URL: "https://procore.example.com" })
    ).toBeNull();
  });
});

describe("sign-in return address", () => {
  const shared = {
    SHARED_HOSTING: "true",
    TENANT_BASE_DOMAIN: "steelbuild-pro.com",
  };
  const withShared = <T>(fn: () => T) => {
    const before = process.env.SHARED_HOSTING;
    process.env.SHARED_HOSTING = "true";
    try {
      return fn();
    } finally {
      if (before === undefined) delete process.env.SHARED_HOSTING;
      else process.env.SHARED_HOSTING = before;
    }
  };

  it("sends the browser to the company named in state, on this service's domain only", () => {
    const target = withShared(() =>
      procoreCallbackTarget(
        { code: "abc12345", state: `fmsteel.${NONCE}` },
        shared
      )
    );
    expect(target).toBe(
      `https://fmsteel.steelbuild-pro.com/procore/connect?code=abc12345&state=fmsteel.${NONCE}`
    );
  });

  it("refuses a state that could point somewhere else", () => {
    for (const state of [
      `evil.com/x.${NONCE}`,
      `a.b.${NONCE}`,
      `fmsteel@evil.${NONCE}`,
      "fmsteel.short",
      undefined,
    ])
      expect(
        withShared(() =>
          procoreCallbackTarget({ code: "abc12345", state }, shared)
        )
      ).toBeNull();
  });

  it("passes on a refusal at Procore without a code", () => {
    const target = withShared(() =>
      procoreCallbackTarget(
        { error: "access_denied", state: `fmsteel.${NONCE}` },
        shared
      )
    );
    expect(target).toContain("error=denied");
    expect(target).not.toContain("code=");
  });
});

describe("reading Procore records", () => {
  it("never copies a private RFI or submittal", () => {
    expect(
      toRecord("rfi", {
        id: 1,
        number: "3",
        subject: "Owner change",
        private: true,
      })
    ).toBeNull();
    expect(
      toRecord("submittal", { id: 2, title: "Pricing", private: true })
    ).toBeNull();
    expect(
      toRecord("rfi", { id: 3, number: "4", subject: "Shared", private: false })
    ).toMatchObject({ externalId: "3" });
    // A format change on Procore's side must not let one through.
    expect(toRecord("rfi", { id: 4, number: "5", private: "true" })).toBeNull();
    expect(toRecord("submittal", { id: 5, title: "X", private: 1 })).toBeNull();
  });

  it("copies an RFI or submittal only when Procore says it is not private", () => {
    // No flag at all, or a form not recognized: left out.
    expect(
      toRecord("rfi", { id: 6, number: "7", subject: "No flag" })
    ).toBeNull();
    expect(
      toRecord("submittal", { id: 7, title: "Odd", private: "no" })
    ).toBeNull();
    // Drawings have no private flag and are copied as before.
    expect(
      toRecord("drawing", { id: 8, number: "S-1", title: "Plan" })
    ).not.toBeNull();
    expect(
      withheldIds("rfi", [
        { id: 1, private: false },
        { id: 2, private: true },
        { id: 3 },
        { id: 4, private: "true" },
        { private: true },
      ])
    ).toEqual(["2", "3", "4"]);
    expect(withheldIds("drawing", [{ id: 1 }])).toEqual([]);
    expect(flagMissing("submittal", [{ id: 1 }, { id: 2 }])).toBe(true);
    expect(
      flagMissing("submittal", [{ id: 1, private: false }, { id: 2 }])
    ).toBe(false);
    expect(flagMissing("drawing", [{ id: 1 }])).toBe(false);
  });

  it("keeps the few fields shown, whatever shape Procore sends", () => {
    expect(
      toRecord("rfi", {
        id: 91,
        number: "12",
        subject: "  Embed plate\n elevation at grid C ",
        status: "open",
        due_date: "2026-12-10",
        ball_in_court: { id: 4, name: "Jane Architect" },
        updated_at: "2026-12-01T10:00:00Z",
        questions: [{ body: "long text that is not kept" }],
        private: false,
      })
    ).toMatchObject({
      externalId: "91",
      number: "12",
      title: "Embed plate elevation at grid C",
      status: "open",
      dueDate: "2026-12-10",
      ballInCourt: "Jane Architect",
    });
    expect(
      toRecord("submittal", {
        id: 5,
        formatted_number: "05 12 00-3",
        title: "Anchor rod shop drawings",
        status: { id: 1, name: "Open" },
        ball_in_court: [{ name: "A" }, { name: "B" }, { name: "A" }],
        revision: 1,
        private: false,
      })
    ).toMatchObject({
      number: "05 12 00-3",
      status: "Open",
      ballInCourt: "A, B",
      revision: "1",
    });
    expect(
      toRecord("drawing", {
        id: 77,
        number: "S-301",
        title: "Framing plan",
        revision_number: "3",
        current: true,
        discipline: { name: "Structural" },
      })
    ).toMatchObject({
      number: "S-301",
      revision: "3",
      discipline: "Structural",
      status: "current",
    });
  });

  it("skips anything without an id", () => {
    expect(toRecord("rfi", { subject: "x" })).toBeNull();
    expect(toRecord("rfi", "nonsense")).toBeNull();
  });

  it("links to the record in Procore", () => {
    expect(procoreRecordUrl("https://app.procore.com", 10, "rfi", "91")).toBe(
      "https://app.procore.com/10/project/rfi/show/91"
    );
  });
});
