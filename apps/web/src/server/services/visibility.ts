import "server-only";
import { roleIdsForHiringManager, type RoleVisibility, type Scope } from "@ii/database";
import { isLimitedToAssignedRoles, type Role } from "@ii/shared";

/**
 * Hiring-manager scoping (spec 04 D3): owners and recruiters see every role (`null`); hiring
 * managers only the roles they are assigned to. Every role, candidate and application query in
 * the services takes this value; IDs outside it are reported as not found.
 */
export async function visibleRoleIds(scope: Scope, role: Role): Promise<RoleVisibility> {
  if (!isLimitedToAssignedRoles(role)) return null;
  const userId = scope.ctx.userId;
  if (!userId) return [];
  return roleIdsForHiringManager(scope, userId);
}

export function canSeeRole(visible: RoleVisibility, roleId: string): boolean {
  return visible === null || visible.includes(roleId);
}
