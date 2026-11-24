import { describe, expect, it } from "vitest";
import { ForbiddenError } from "@shared/_core/errors";
import { authFailureStatus } from "./authFailure";

describe("sign-in failure status for file routes", () => {
  it("is 401 when the visitor is not signed in", () => {
    expect(authFailureStatus(ForbiddenError("Invalid session cookie"))).toBe(
      401
    );
  });
  it("is 503 when the session could not be checked (database not answering)", () => {
    expect(
      authFailureStatus(
        Object.assign(new Error("connect ECONNREFUSED"), {
          code: "ECONNREFUSED",
        })
      )
    ).toBe(503);
    expect(authFailureStatus(undefined)).toBe(503);
  });
});
