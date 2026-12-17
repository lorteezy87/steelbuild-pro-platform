import { describe, expect, it } from "vitest";
import { isFieldUser, type RefData } from "./ref";

const ref = (me: Partial<RefData["me"]>) =>
  ({
    me: {
      isAdmin: false,
      accessType: "team_member",
      managesProjects: false,
      approves: false,
      ...me,
    },
  }) as RefData;

describe("who lands on Today", () => {
  it("a foreman on a field seat with nothing to approve", () => {
    expect(isFieldUser(ref({}))).toBe(true);
  });
  it("not an admin, an office seat, a PM or an approver", () => {
    expect(isFieldUser(ref({ isAdmin: true }))).toBe(false);
    expect(isFieldUser(ref({ accessType: "full" }))).toBe(false);
    expect(isFieldUser(ref({ managesProjects: true }))).toBe(false);
    expect(isFieldUser(ref({ approves: true }))).toBe(false);
    expect(isFieldUser(undefined)).toBe(false);
  });
});
