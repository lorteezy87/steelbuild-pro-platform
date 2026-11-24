import { describe, expect, it } from "vitest";
import { assertReportTransition } from "./dailyPosting";

describe("daily report state machine", () => {
  it.each(["draft", "rejected", "approved"])("cannot approve %s", status => {
    expect(() => assertReportTransition(status, "approve")).toThrow();
  });
  it("permits only valid transitions", () => {
    expect(() => assertReportTransition("submitted", "approve")).not.toThrow();
    expect(() => assertReportTransition("approved", "save")).toThrow();
    expect(() => assertReportTransition("submitted", "save")).toThrow();
    expect(() => assertReportTransition("draft", "reopen")).toThrow();
    expect(() => assertReportTransition("approved", "reject")).toThrow();
  });
});
