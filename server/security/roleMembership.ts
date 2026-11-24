import {
  applicableRoleIds,
  visibleProjectIds,
  type SecurityData,
} from "./access";

/** Sharing recognizes explicit assignments at any scope and automatic roles only
 * on jobs the viewer may see. Reuse the permission engine's configured automatic
 * role IDs / membership and visibility rules rather than hard-coding role keys. */
export function effectiveRoleIds(s: SecurityData): number[] {
  const ids = new Set(s.assignments.map(a => a.roleId));
  for (const projectId of visibleProjectIds(s))
    for (const roleId of applicableRoleIds(s, projectId)) ids.add(roleId);
  return [...ids];
}
