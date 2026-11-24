import { describe, expect, it } from "vitest";
import { dashboardVisible } from "../../shared/dashboardWidgets";
import { effectiveRoleIds } from "./roleMembership";
import type { SecurityData } from "./access";

function security(overrides: Partial<SecurityData> = {}): SecurityData {
  return {
    userId: 7,
    isAdmin: false,
    accessType: "full",
    roles: new Map(
      [10, 20, 30, 40].map(id => [
        id,
        {
          id,
          key: `configured_role_${id}`,
          privileges: new Map([
            [
              "project.view",
              id === 40 ? ("deny" as const) : ("grant" as const),
            ],
          ]),
        },
      ])
    ),
    assignments: [],
    projectWorkspace: new Map([
      [1, 101],
      [2, 102],
    ]),
    pmProjectIds: new Set(),
    assigneeProjectIds: new Set(),
    autoRoleIds: { pm: 20, assignee: 30 },
    ...overrides,
  };
}
const shared = { ownerId: 99, isShared: true, shareRoleIds: [20, 30] };
const sees = (s: SecurityData, b = shared) =>
  dashboardVisible(b, s.userId, s.isAdmin, effectiveRoleIds(s));

describe("effective role membership for dashboard sharing (DB-free)", () => {
  it("includes explicit assignments at every scope, even without visible jobs", () => {
    const s = security({
      assignments: [
        { roleId: 10, scopeType: "global", scopeId: null },
        { roleId: 20, scopeType: "workspace", scopeId: 999 },
        { roleId: 30, scopeType: "project", scopeId: 999 },
        { roleId: 30, scopeType: "global", scopeId: null },
      ],
    });
    expect(effectiveRoleIds(s)).toEqual([10, 20, 30]);
    expect(sees(s)).toBe(true);
  });
  it("recognizes a PM derived only from managerId on a visible project", () => {
    const s = security({ pmProjectIds: new Set([1]) });
    expect(s.assignments).toEqual([]);
    expect(effectiveRoleIds(s)).toEqual([20]);
    expect(sees(s, { ...shared, shareRoleIds: [20] })).toBe(true);
  });
  it("recognizes an Assignee derived only from task assignments on a visible project", () => {
    const s = security({ assigneeProjectIds: new Set([2]) });
    expect(effectiveRoleIds(s)).toEqual([30]);
    expect(sees(s, { ...shared, shareRoleIds: [30] })).toBe(true);
  });
  it("unions and deduplicates explicit, PM and Assignee roles", () => {
    expect(
      effectiveRoleIds(
        security({
          assignments: [{ roleId: 20, scopeType: "global", scopeId: null }],
          pmProjectIds: new Set([1, 2]),
          assigneeProjectIds: new Set([1, 2]),
        })
      )
    ).toEqual([20, 30]);
  });
  it("does not count automatic roles on hidden or nonexistent projects", () => {
    const s = security({
      assignments: [{ roleId: 40, scopeType: "project", scopeId: 1 }],
      pmProjectIds: new Set([1, 999]),
      assigneeProjectIds: new Set([1, 999]),
    });
    expect(effectiveRoleIds(s)).toEqual([40]);
    expect(sees(s)).toBe(false);
  });
  it("respects access-type caps when deciding which automatic memberships apply", () => {
    const s = security({
      accessType: "passive",
      pmProjectIds: new Set([1]),
      assigneeProjectIds: new Set([2]),
    });
    expect(effectiveRoleIds(s)).toEqual([]);
  });
  it("uses configured role IDs and handles disabled automatic roles", () => {
    const s = security({
      autoRoleIds: { pm: 10, assignee: null },
      pmProjectIds: new Set([1]),
      assigneeProjectIds: new Set([2]),
    });
    expect(effectiveRoleIds(s)).toEqual([10]);
  });
  it("rejects role mismatches and users with no membership", () => {
    expect(sees(security())).toBe(false);
    expect(
      sees(security({ pmProjectIds: new Set([1]) }), {
        ...shared,
        shareRoleIds: [30],
      })
    ).toBe(false);
  });
  it("preserves the administrator bypass for private and role-restricted dashboards", () => {
    expect(
      sees(security({ isAdmin: true }), { ...shared, isShared: false })
    ).toBe(true);
    expect(sees(security({ isAdmin: true }))).toBe(true);
  });
  it("preserves owner access even without roles and when private", () => {
    expect(sees(security(), { ...shared, ownerId: 7, isShared: false })).toBe(
      true
    );
  });
  it("does not make other private dashboards visible through automatic roles", () => {
    expect(
      sees(security({ pmProjectIds: new Set([1]) }), {
        ...shared,
        isShared: false,
      })
    ).toBe(false);
  });
});
