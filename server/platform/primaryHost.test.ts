import { describe, expect, it } from "vitest";
import { primaryHost } from "./primaryHost";

describe("primaryHost", () => {
  const hosts = [
    "zippy-dedication-production.up.railway.app",
    "pilot.steelbuild-pro.com",
  ];

  it("prefers the company's subdomain over a Railway default domain", () => {
    expect(primaryHost(hosts, "steelbuild-pro.com")).toBe(
      "pilot.steelbuild-pro.com"
    );
  });

  it("falls back to the first hostname", () => {
    expect(primaryHost(hosts, undefined)).toBe(hosts[0]);
    expect(primaryHost(["acme.example.com"], "steelbuild-pro.com")).toBe(
      "acme.example.com"
    );
  });

  it("does not match a lookalike domain", () => {
    expect(
      primaryHost(
        ["x.up.railway.app", "pilot.evilsteelbuild-pro.com"],
        "steelbuild-pro.com"
      )
    ).toBe("x.up.railway.app");
  });

  it("refuses a company with no hostname", () => {
    expect(() => primaryHost([], "steelbuild-pro.com")).toThrow();
  });
});
